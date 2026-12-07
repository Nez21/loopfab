import { git } from '@loopfab/attempt'
import { Effect } from 'effect'

import type { ChangeStatus, ChangedFile } from './model.ts'

const DIFF_OPTIONS = ['-z', '-M', '--no-ext-diff', '--no-textconv', '--no-color', '--full-index']

const STATUS: Readonly<Record<string, ChangeStatus>> = {
    A: 'added',
    M: 'modified',
    R: 'renamed',
    D: 'deleted',
    T: 'type-changed',
}

interface RawEntry {
    readonly path: string
    readonly previousPath?: string
    readonly status: ChangeStatus
    readonly mode: string
}

const parseRaw = (output: string): RawEntry[] => {
    const tokens = output.split('\0')
    const entries: RawEntry[] = []
    let index = 0

    while (index < tokens.length && tokens[index] !== '') {
        const fields = (tokens[index] ?? '').slice(1).split(' ', 5)
        const mode = fields[1] ?? ''
        const code = fields[4] ?? ''
        const status = STATUS[code.charAt(0)] ?? 'modified'

        if (status === 'renamed') {
            entries.push({ previousPath: tokens[index + 1] ?? '', path: tokens[index + 2] ?? '', status, mode })
            index += 3
        } else {
            entries.push({ path: tokens[index + 1] ?? '', status, mode })
            index += 2
        }
    }

    return entries
}

interface Counts {
    readonly binary: boolean
    readonly lines: number
}

const parseNumstat = (output: string): Map<string, Counts> => {
    const tokens = output.split('\0')
    const counts = new Map<string, Counts>()
    let index = 0

    while (index < tokens.length && tokens[index] !== '') {
        const [added = '', deleted = '', path = ''] = (tokens[index] ?? '').split('\t', 3)
        const isBinary = added === '-'
        const value = { binary: isBinary, lines: isBinary ? 0 : Number(added) + Number(deleted) }

        if (path === '') {
            counts.set(tokens[index + 2] ?? '', value)
            index += 3
        } else {
            counts.set(path, value)
            index += 1
        }
    }

    return counts
}

export const changedFiles = Effect.fnUntraced(function* (repository: string, base: string, head: string) {
    const raw = yield* git('input', repository, 'diff-raw', ['diff', '--raw', ...DIFF_OPTIONS, base, head])
    const numstat = yield* git('input', repository, 'diff-numstat', ['diff', '--numstat', ...DIFF_OPTIONS, base, head])
    const counts = parseNumstat(numstat.toString('utf8'))

    return parseRaw(raw.toString('utf8'))
        .map((entry): ChangedFile => ({
            ...entry,
            ...(counts.get(entry.path) ?? { binary: false, lines: 0 }),
        }))
        .toSorted((left, right) => left.path.localeCompare(right.path, 'en'))
})
