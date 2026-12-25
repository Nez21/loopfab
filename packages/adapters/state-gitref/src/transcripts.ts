import { TranscriptError, Transcripts, transcriptInputProblem, transcriptReferencePrefix } from '@loopfab/contracts'
import type { RunStateError } from '@loopfab/contracts'
import { Effect, Layer, Option } from 'effect'

import { appendCommit, resolveReference, writeBlob } from './append.ts'
import { git } from './git.ts'

const FILE = /^(\d+)\.jsonl$/
const fileName = (number: number) => `${String(number).padStart(4, '0')}.jsonl`

const toTranscriptError = (error: RunStateError) =>
    new TranscriptError({
        operation: error.operation,
        ...(error.id !== undefined && { id: error.id }),
        ...(error.detail !== undefined && { detail: error.detail }),
    })

const validate = (id: string) => {
    const problem = transcriptInputProblem(id)

    return problem === undefined
        ? Effect.void
        : Effect.fail(new TranscriptError({ operation: 'validate', id, detail: problem }))
}

const numbersIn = (names: string) =>
    names
        .split('\n')
        .flatMap((name) => {
            const number = FILE.exec(name)?.[1]

            return number === undefined ? [] : [Number(number)]
        })
        .toSorted((left, right) => left - right)

const resolve = (repository: string, id: string) =>
    resolveReference(repository, 'resolve-transcripts', id, transcriptReferencePrefix + id)

const listAt = (repository: string, id: string, commit: string) =>
    Effect.map(git(repository, 'list-transcripts', id, ['ls-tree', '--name-only', commit]), (output) =>
        numbersIn(output.toString('utf8')),
    )

const add = (repository: string) => (id: string, transcript: string) =>
    Effect.gen(function* () {
        yield* validate(id)
        yield* Effect.gen(function* () {
            const blob = yield* writeBlob(repository, 'write-transcripts', id, transcript)
            yield* appendCommit(repository, {
                id,
                reference: transcriptReferencePrefix + id,
                name: 'transcripts',
                entries: Effect.fnUntraced(function* (parent) {
                    if (Option.isNone(parent)) {
                        return `100644 blob ${blob}\t${fileName(1)}\n`
                    }

                    const tree = yield* git(repository, 'read-transcripts', id, ['ls-tree', parent.value])
                    const numbers = yield* listAt(repository, id, parent.value)

                    return `${tree.toString('utf8')}100644 blob ${blob}\t${fileName((numbers.at(-1) ?? 0) + 1)}\n`
                }),
            })
        }).pipe(Effect.mapError(toTranscriptError))
    })

const list = (repository: string) => (id: string) =>
    Effect.gen(function* () {
        yield* validate(id)

        return yield* Effect.gen(function* () {
            const commit = yield* resolve(repository, id)

            return Option.isNone(commit) ? [] : yield* listAt(repository, id, commit.value)
        }).pipe(Effect.mapError(toTranscriptError))
    })

const read = (repository: string) => (id: string, number: number) =>
    Effect.gen(function* () {
        yield* validate(id)

        return yield* Effect.gen(function* () {
            const commit = yield* resolve(repository, id)

            if (Option.isNone(commit) || !(yield* listAt(repository, id, commit.value)).includes(number)) {
                return Option.none<string>()
            }

            const blob = yield* git(repository, 'read-transcripts', id, [
                'cat-file',
                'blob',
                `${commit.value}:${fileName(number)}`,
            ])

            return Option.some(blob.toString('utf8'))
        }).pipe(Effect.mapError(toTranscriptError))
    })

export const makeGitTranscripts = (repository: string): Layer.Layer<Transcripts> =>
    Layer.succeed(Transcripts, { add: add(repository), list: list(repository), read: read(repository) })
