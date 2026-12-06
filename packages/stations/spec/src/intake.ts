import { join } from 'node:path'

import { git } from '@loopfab/attempt'
import { Effect } from 'effect'

const ENTRY = /^(\d{6}) (\w+) ([0-9a-f]+)\t/s
const LITERAL = { GIT_LITERAL_PATHSPECS: '1' }

interface Entry {
    readonly mode: string
    readonly type: string
    readonly object: string
    readonly path: string
}

const listEntries = Effect.fnUntraced(function* (source: string, commit: string, directory: string) {
    const output = yield* git(
        'intake',
        source,
        'list-draft',
        ['ls-tree', '-rz', '--full-tree', commit, '--', directory],
        {
            env: LITERAL,
        },
    )
    const records = output.toString('latin1').split('\0')
    records.pop()
    const entries: Entry[] = []

    for (const record of records) {
        const match = ENTRY.exec(record)

        if (!match?.[1] || !match[2] || !match[3]) {
            return
        }

        entries.push({ mode: match[1], type: match[2], object: match[3], path: record.slice(match[0].length) })
    }

    return entries
})

const haveSameEntries = (left: readonly Entry[], right: readonly Entry[]) =>
    left.length === right.length &&
    left.every(
        (entry, index) =>
            entry.path === right[index]?.path &&
            entry.mode === right[index].mode &&
            entry.object === right[index].object,
    )

export const selectDraft = Effect.fnUntraced(function* (
    scratch: string,
    source: string,
    base: string,
    commit: string,
    directory: string,
) {
    const prefix = `${directory}/`
    const original = yield* listEntries(source, base, directory)
    const candidate = yield* listEntries(source, commit, directory)

    if (
        !original ||
        !candidate ||
        candidate.some((entry) => !entry.path.startsWith(prefix) || !['100644', '100755'].includes(entry.mode))
    ) {
        return { _tag: 'invalid-candidate' } as const
    }

    if (candidate.length === 0 || haveSameEntries(original, candidate)) {
        return { _tag: 'no-changes' } as const
    }

    const index = { env: { ...LITERAL, GIT_INDEX_FILE: join(scratch, 'draft.index') } }
    yield* git('intake', source, 'read-base-tree', ['read-tree', base], index)

    if (original.length > 0) {
        const removal = `0 ${'0'.repeat(base.length)}\t`
        yield* git('intake', source, 'remove-base-draft', ['update-index', '-z', '--index-info'], {
            ...index,
            input: Buffer.from(original.map((entry) => `${removal}${entry.path}\0`).join(''), 'latin1'),
        })
    }

    const additions = candidate.map((entry) => `${entry.mode} ${entry.object}\t${entry.path}\0`).join('')
    yield* git('intake', source, 'add-draft', ['update-index', '-z', '--add', '--index-info'], {
        ...index,
        input: Buffer.from(additions, 'latin1'),
    })
    const tree = yield* git('intake', source, 'write-draft-tree', ['write-tree'], index)

    return { _tag: 'selected', tree: tree.toString('utf8').trim() } as const
})
