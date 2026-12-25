import { Telemetry, TelemetryError, telemetryInputProblem, telemetryReferencePrefix } from '@loopfab/contracts'
import type { RunStateError, TelemetryLog } from '@loopfab/contracts'
import { Effect, Layer, Option } from 'effect'

import { git, runGit } from './git.ts'

const LOG = 'telemetry.jsonl'
const ATTEMPTS = 5

const toTelemetryError = (error: RunStateError) =>
    new TelemetryError({
        operation: error.operation,
        ...(error.id !== undefined && { id: error.id }),
        ...(error.detail !== undefined && { detail: error.detail }),
    })

const resolveLog = Effect.fnUntraced(function* (repository: string, id: string) {
    const result = yield* runGit(repository, 'resolve-telemetry', id, [
        'rev-parse',
        '--verify',
        '--quiet',
        '--end-of-options',
        telemetryReferencePrefix + id + '^{commit}',
    ])

    return result.code === 0 ? Option.some(result.stdout.toString('utf8').trim()) : Option.none<string>()
})

const readLog = (repository: string, id: string, commit: string) =>
    git(repository, 'read-telemetry', id, ['cat-file', 'blob', `${commit}:${LOG}`])

const appendOnce = Effect.fnUntraced(function* (repository: string, id: string, entry: string) {
    const parent = yield* resolveLog(repository, id)
    const previous = Option.isSome(parent) ? yield* readLog(repository, id, parent.value) : Buffer.alloc(0)
    const blob = (yield* git(repository, 'write-telemetry', id, ['hash-object', '-w', '--stdin'], {
        input: Buffer.concat([previous, Buffer.from(entry + '\n')]),
    }))
        .toString('utf8')
        .trim()
    const tree = (yield* git(repository, 'write-telemetry', id, ['mktree'], { input: `100644 blob ${blob}\t${LOG}\n` }))
        .toString('utf8')
        .trim()
    const commit = (yield* git(repository, 'write-telemetry', id, [
        'commit-tree',
        tree,
        ...Option.match(parent, { onNone: () => [], onSome: (old) => ['-p', old] }),
        '-m',
        `loopfab telemetry ${id}`,
    ]))
        .toString('utf8')
        .trim()
    const reference = telemetryReferencePrefix + id
    const updated = yield* runGit(repository, 'update-telemetry', id, ['update-ref', '--stdin'], {
        input: Option.match(parent, {
            onNone: () => `create ${reference} ${commit}\n`,
            onSome: (old) => `update ${reference} ${commit} ${old}\n`,
        }),
    }).pipe(Effect.uninterruptible)

    if (updated.code === 0) {
        return true
    }

    const current = yield* resolveLog(repository, id)

    if (Option.getOrUndefined(current) === Option.getOrUndefined(parent)) {
        return yield* new TelemetryError({
            operation: 'update-telemetry',
            id,
            detail: updated.stderr.toString('utf8').trimEnd(),
        })
    }

    return false
})

const append = (repository: string) =>
    Effect.fnUntraced(function* (id: string, entry: string) {
        const problem = telemetryInputProblem(id, entry)

        if (problem !== undefined) {
            return yield* new TelemetryError({ operation: 'validate', id, detail: problem })
        }

        for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
            if (
                yield* appendOnce(repository, id, entry).pipe(
                    Effect.mapError((error) => (error._tag === 'telemetry-error' ? error : toTelemetryError(error))),
                )
            ) {
                return
            }
        }

        return yield* new TelemetryError({
            operation: 'update-telemetry',
            id,
            detail: `the log kept changing during ${ATTEMPTS} attempts`,
        })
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
