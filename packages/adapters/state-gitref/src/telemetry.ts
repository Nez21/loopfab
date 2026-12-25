import { Telemetry, TelemetryError, telemetryInputProblem, telemetryReferencePrefix } from '@loopfab/contracts'
import type { RunStateError, TelemetryLog } from '@loopfab/contracts'
import { Effect, Layer, Option } from 'effect'

import { appendCommit, resolveReference, writeBlob } from './append.ts'
import { git } from './git.ts'

const LOG = 'telemetry.jsonl'

const toTelemetryError = (error: RunStateError) =>
    new TelemetryError({
        operation: error.operation,
        ...(error.id !== undefined && { id: error.id }),
        ...(error.detail !== undefined && { detail: error.detail }),
    })

const resolveLog = (repository: string, id: string) =>
    resolveReference(repository, 'resolve-telemetry', id, telemetryReferencePrefix + id)

const readLog = (repository: string, id: string, commit: string) =>
    git(repository, 'read-telemetry', id, ['cat-file', 'blob', `${commit}:${LOG}`])

const append = (repository: string) =>
    Effect.fnUntraced(function* (id: string, entry: string) {
        const problem = telemetryInputProblem(id, entry)

        if (problem !== undefined) {
            return yield* new TelemetryError({ operation: 'validate', id, detail: problem })
        }

        yield* appendCommit(repository, {
            id,
            reference: telemetryReferencePrefix + id,
            name: 'telemetry',
            entries: Effect.fnUntraced(function* (parent) {
                const previous = Option.isSome(parent) ? yield* readLog(repository, id, parent.value) : Buffer.alloc(0)
                const log = Buffer.concat([previous, Buffer.from(entry + '\n')])

                return `100644 blob ${yield* writeBlob(repository, 'write-telemetry', id, log)}\t${LOG}\n`
            }),
        }).pipe(Effect.mapError(toTelemetryError))
    })

const read = (repository: string) => (id: string) =>
    Effect.gen(function* () {
        const problem = telemetryInputProblem(id, '')

        if (problem !== undefined) {
            return yield* new TelemetryError({ operation: 'validate', id, detail: problem })
        }

        const commit = yield* resolveLog(repository, id)

        if (Option.isNone(commit)) {
            return Option.none<readonly string[]>()
        }

        const log = (yield* readLog(repository, id, commit.value)).toString('utf8')

        return Option.some<readonly string[]>(log.split('\n').filter((line) => line !== ''))
    }).pipe(Effect.mapError((error) => (error._tag === 'telemetry-error' ? error : toTelemetryError(error))))

const list = (repository: string) =>
    git(repository, 'list-telemetry', undefined, [
        'for-each-ref',
        '--format=%(refname:lstrip=3) %(committerdate:unix)',
        telemetryReferencePrefix,
    ]).pipe(
        Effect.map((output) =>
            output
                .toString('utf8')
                .split('\n')
                .filter((line) => line !== '')
                .map((line): TelemetryLog => {
                    const [id = '', seconds = '0'] = line.split(' ', 2)

                    return { id, appendedAt: Number(seconds) * 1000 }
                }),
        ),
        Effect.mapError(toTelemetryError),
    )

export const makeGitTelemetry = (repository: string): Layer.Layer<Telemetry> =>
    Layer.succeed(Telemetry, { append: append(repository), read: read(repository), list: list(repository) })
