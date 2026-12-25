import type { RunStateError } from '@loopfab/contracts'
import { Effect, Option } from 'effect'

import { git, runGit, stateError } from './git.ts'

const ATTEMPTS = 5

const text = (output: Buffer) => output.toString('utf8').trim()

export const resolveReference = Effect.fnUntraced(function* (
    repository: string,
    operation: string,
    id: string,
    reference: string,
) {
    const result = yield* runGit(repository, operation, id, [
        'rev-parse',
        '--verify',
        '--quiet',
        '--end-of-options',
        reference + '^{commit}',
    ])

    return result.code === 0 ? Option.some(text(result.stdout)) : Option.none<string>()
})

export const writeBlob = (repository: string, operation: string, id: string, input: Buffer | string) =>
    Effect.map(git(repository, operation, id, ['hash-object', '-w', '--stdin'], { input }), text)

interface Append {
    readonly id: string
    readonly reference: string
    readonly name: string
    /**
    The `git mktree` input of the next commit, given the commit the reference points at.
    */
    readonly entries: (parent: Option.Option<string>) => Effect.Effect<string, RunStateError>
}

const appendOnce = Effect.fnUntraced(function* (repository: string, { id, reference, name, entries }: Append) {
    const parent = yield* resolveReference(repository, `resolve-${name}`, id, reference)
    const input = yield* entries(parent)
    const tree = text(yield* git(repository, `write-${name}`, id, ['mktree'], { input }))
    const commit = text(
        yield* git(repository, `write-${name}`, id, [
            'commit-tree',
            tree,
            ...Option.match(parent, { onNone: () => [], onSome: (old) => ['-p', old] }),
            '-m',
            `loopfab ${name} ${id}`,
        ]),
    )
    const updated = yield* runGit(repository, `update-${name}`, id, ['update-ref', '--stdin'], {
        input: Option.match(parent, {
            onNone: () => `create ${reference} ${commit}\n`,
            onSome: (old) => `update ${reference} ${commit} ${old}\n`,
        }),
    }).pipe(Effect.uninterruptible)

    if (updated.code === 0) {
        return true
    }

    const current = yield* resolveReference(repository, `resolve-${name}`, id, reference)

    if (Option.getOrUndefined(current) === Option.getOrUndefined(parent)) {
        return yield* stateError(`update-${name}`, id, updated.stderr.toString('utf8'))
    }

    return false
})

export const appendCommit = Effect.fnUntraced(function* (repository: string, append: Append) {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
        if (yield* appendOnce(repository, append)) {
            return
        }
    }

    return yield* stateError(
        `update-${append.name}`,
        append.id,
        `the reference kept changing during ${ATTEMPTS} attempts`,
    )
})
