import { logInputProblem } from '@loopfab/contracts'
import type { RunStateError } from '@loopfab/contracts'
import { Effect, Option } from 'effect'

import { appendCommit, resolveReference, writeBlob } from './append.ts'
import { git } from './git.ts'

interface LogKind<E> {
    readonly name: string
    readonly prefix: string
    readonly file: string
    readonly fail: (failure: { readonly operation: string; readonly id?: string; readonly detail?: string }) => E
}

export const makeLog = <E>(repository: string, { name, prefix, file, fail }: LogKind<E>) => {
    const toFailure = ({ operation, id, detail }: Pick<RunStateError, 'operation' | 'id' | 'detail'>) =>
        fail({ operation, ...(id !== undefined && { id }), ...(detail !== undefined && { detail }) })

    const validate = (id: string, entry: string) => {
        const problem = logInputProblem(id, entry)

        return problem === undefined ? Effect.void : Effect.fail(fail({ operation: 'validate', id, detail: problem }))
    }

    const readAt = (id: string, commit: string) =>
        git(repository, `read-${name}`, id, ['cat-file', 'blob', `${commit}:${file}`])

    const append = (id: string, entry: string) =>
        Effect.andThen(
            validate(id, entry),
            appendCommit(repository, {
                id,
                reference: prefix + id,
                name,
                entries: Effect.fnUntraced(function* (parent) {
                    const previous = Option.isSome(parent) ? yield* readAt(id, parent.value) : Buffer.alloc(0)
                    const log = Buffer.concat([previous, Buffer.from(entry + '\n')])

                    return `100644 blob ${yield* writeBlob(repository, `write-${name}`, id, log)}\t${file}\n`
                }),
            }).pipe(Effect.mapError(toFailure)),
        )

    const read = (id: string) =>
        Effect.andThen(
            validate(id, ''),
            Effect.gen(function* () {
                const commit = yield* resolveReference(repository, `resolve-${name}`, id, prefix + id)

                if (Option.isNone(commit)) {
                    return Option.none<readonly string[]>()
                }

                const log = (yield* readAt(id, commit.value)).toString('utf8')

                return Option.some<readonly string[]>(log.split('\n').filter((line) => line !== ''))
            }).pipe(Effect.mapError(toFailure)),
        )

    return { append, read, toFailure }
}
