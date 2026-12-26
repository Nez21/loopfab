import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { RunConflict, RunState, RunStatus, WorkItemId, isRunFilePath, runReferencePrefixes } from '@loopfab/contracts'
import type { RunSnapshot, RunStateError, RunSummary, StoredRun } from '@loopfab/contracts'
import { Effect, Layer, Option, Schema } from 'effect'

import { git, runGit, stateError } from './git.ts'

const RECORD = 'run.json'
const FILES = 'files/'
const MAX_OBJECT_HEADER_BYTES = 128
const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const isWorkItemId = Schema.is(WorkItemId)
const decodeRecord = Schema.decodeUnknownOption(
    Schema.fromJsonString(
        Schema.Struct({
            status: RunStatus,
            checkpoint: Schema.NullOr(Schema.String.check(Schema.isPattern(COMMIT_ID))),
        }),
    ),
    { onExcessProperty: 'error' },
)

interface Namespace {
    readonly runs: string
    readonly checkpoints: string
}

const lines = (output: Buffer): string[] =>
    output
        .toString('utf8')
        .split('\n')
        .filter((line) => line !== '')

const readObjects = Effect.fnUntraced(function* (
    repository: string,
    operation: string,
    id: string | undefined,
    names: readonly string[],
    maxOutputBytes?: number,
) {
    if (names.length === 0) {
        return []
    }

    const output = yield* git(repository, operation, id, ['cat-file', '--batch'], {
        input: names.map((name) => `${name}\n`).join(''),
        ...(maxOutputBytes !== undefined && { maxOutputBytes }),
    })
    const objects: Buffer[] = []
    let offset = 0

    for (const name of names) {
        const end = output.indexOf(10, offset)
        const header = end === -1 ? [] : output.subarray(offset, end).toString('utf8').split(' ')

        if (header.length !== 3 || header[1] !== 'blob') {
            return yield* stateError(operation, id, `${name} is not a blob`)
        }

        const size = Number(header[2])
        objects.push(output.subarray(end + 1, end + 1 + size))
        offset = end + 1 + size + 1
    }

    return objects
})

const resolveRun = Effect.fnUntraced(function* (repository: string, namespace: Namespace, id: string) {
    const result = yield* runGit(repository, 'resolve-run', id, [
        'rev-parse',
        '--verify',
        '--quiet',
        '--end-of-options',
        namespace.runs + id + '^{commit}',
    ])

    return result.code === 0 ? Option.some(result.stdout.toString('utf8').trim()) : Option.none<string>()
})

const load = (repository: string, namespace: Namespace) =>
    Effect.fnUntraced(function* (id: string) {
        if (!isWorkItemId(id)) {
            return yield* stateError('validate', id, 'invalid run id')
        }

        const revision = yield* resolveRun(repository, namespace, id)

        if (Option.isNone(revision)) {
            return Option.none<StoredRun>()
        }

        const entries = (yield* git(repository, 'read-tree', id, [
            'ls-tree',
            '-r',
            '-l',
            '-z',
            '--full-tree',
            revision.value,
        ]))
            .toString('utf8')
            .split('\0')
            .filter((entry) => entry !== '')
            .map((entry) => {
                const tab = entry.indexOf('\t')
                const [mode, type, object, size] = entry.slice(0, tab).split(/ +/u, 4)

                return { mode, type, object: object ?? '', size: Number(size), path: entry.slice(tab + 1) }
            })
        const files = entries.filter(({ path }) => path.startsWith(FILES))
        const hasRecord = entries.some(({ path }) => path === RECORD)

        if (
            !hasRecord ||
            entries.length !== files.length + 1 ||
            entries.some(({ mode, type }) => mode !== '100644' || type !== 'blob')
        ) {
            return yield* stateError('read-tree', id, 'unexpected run tree')
        }

        const [record = Buffer.alloc(0), ...contents] = yield* readObjects(
            repository,
            'read-files',
            id,
            [`${revision.value}:${RECORD}`, ...files.map(({ object }) => object)],
            entries.reduce((total, { size }) => total + size + MAX_OBJECT_HEADER_BYTES, 0),
        )
        const decoded = decodeRecord(record.toString('utf8'))

        if (Option.isNone(decoded)) {
            return yield* stateError('read-record', id, 'invalid run.json')
        }

        return Option.some<StoredRun>({
            id,
            revision: revision.value,
            status: decoded.value.status,
            checkpoint: Option.fromNullOr(decoded.value.checkpoint),
            files: new Map(
                files.map(({ path }, index) => [path.slice(FILES.length), Uint8Array.from(contents[index] ?? [])]),
            ),
        })
    })

const writeTree = Effect.fnUntraced(function* (repository: string, id: string, snapshot: RunSnapshot) {
    const record = JSON.stringify({ status: snapshot.status, checkpoint: Option.getOrNull(snapshot.checkpoint) })
    const entries: [string, Uint8Array | string][] = [
        [RECORD, record],
        ...[...snapshot.files].map(([path, data]): [string, Uint8Array] => [`${FILES}${path}`, data]),
    ]
    const blobs: string[] = []

    for (const [, data] of entries) {
        const object = yield* git(repository, 'write-blob', id, ['hash-object', '-w', '--stdin'], {
            input: Buffer.from(data),
        })
        blobs.push(object.toString('utf8').trim())
    }

    const directory = yield* Effect.acquireRelease(
        Effect.tryPromise({
            try: () => mkdtemp(join(tmpdir(), 'loopfab-state-')),
            catch: () => stateError('write-tree', id, 'cannot create a temporary index'),
        }),
        (path) => Effect.promise(() => rm(path, { recursive: true, force: true })).pipe(Effect.ignore),
    )
    const index = { GIT_INDEX_FILE: join(directory, 'index') }
    yield* git(repository, 'write-tree', id, ['update-index', '-z', '--add', '--index-info'], {
        env: index,
        input: entries.map(([path], position) => `100644 ${blobs[position]}\t${path}\0`).join(''),
    })

    return (yield* git(repository, 'write-tree', id, ['write-tree'], { env: index })).toString('utf8').trim()
})

const save =
    (repository: string, namespace: Namespace) =>
    (
        id: string,
        snapshot: RunSnapshot,
        expected: Option.Option<string>,
    ): Effect.Effect<string, RunConflict | RunStateError> =>
        Effect.scoped(
            Effect.gen(function* () {
                const checkpoint = Option.getOrUndefined(snapshot.checkpoint)
                const commit = yield* Effect.interruptible(
                    Effect.gen(function* () {
                        if (
                            !isWorkItemId(id) ||
                            snapshot.files.keys().some((path) => !isRunFilePath(path)) ||
                            (checkpoint !== undefined && !COMMIT_ID.test(checkpoint)) ||
                            Option.exists(expected, (revision) => !COMMIT_ID.test(revision))
                        ) {
                            return yield* stateError('validate', id, 'invalid run id, file path or revision')
                        }

                        if (checkpoint !== undefined) {
                            const exists = yield* runGit(repository, 'verify-checkpoint', id, [
                                'cat-file',
                                '-e',
                                checkpoint + '^{commit}',
                            ])

                            if (exists.code !== 0) {
                                return yield* stateError(
                                    'verify-checkpoint',
                                    id,
                                    'checkpoint is not a commit in the repository',
                                )
                            }
                        }

                        const tree = yield* writeTree(repository, id, snapshot)

                        return (yield* git(repository, 'write-commit', id, [
                            'commit-tree',
                            tree,
                            ...Option.match(expected, { onNone: () => [], onSome: (parent) => ['-p', parent] }),
                            '-m',
                            `loopfab run ${id}: ${snapshot.status}`,
                        ]))
                            .toString('utf8')
                            .trim()
                    }),
                )
                const transaction = [
                    'start',
                    Option.match(expected, {
                        onNone: () => `create ${namespace.runs}${id} ${commit}`,
                        onSome: (old) => `update ${namespace.runs}${id} ${commit} ${old}`,
                    }),
                    checkpoint === undefined
                        ? `delete ${namespace.checkpoints}${id}`
                        : `update ${namespace.checkpoints}${id} ${checkpoint}`,
                    'prepare',
                    'commit',
                    '',
                ].join('\n')
                const updated = yield* runGit(repository, 'update-refs', id, ['update-ref', '--stdin'], {
                    input: transaction,
                }).pipe(Effect.uninterruptible)

                if (updated.code === 0) {
                    return commit
                }

                const current = yield* resolveRun(repository, namespace, id)

                return yield* Option.getOrUndefined(current) === Option.getOrUndefined(expected)
                    ? stateError('update-refs', id, updated.stderr.toString('utf8'))
                    : new RunConflict({ id })
            }),
        )

const list = (repository: string, namespace: Namespace) =>
    Effect.gen(function* () {
        const references = lines(
            yield* git(repository, 'list-runs', undefined, [
                'for-each-ref',
                '--format=%(refname:lstrip=4) %(objectname)',
                namespace.runs,
            ]),
        ).map((line) => {
            const [id = '', revision = ''] = line.split(' ', 2)

            return { id, revision }
        })
        const records = yield* readObjects(
            repository,
            'list-runs',
            undefined,
            references.map(({ revision }) => `${revision}:${RECORD}`),
        )
        const runs: RunSummary[] = []

        for (const [index, { id, revision }] of references.entries()) {
            const record = decodeRecord(records[index]?.toString('utf8') ?? '')

            if (Option.isNone(record)) {
                return yield* stateError('list-runs', id, 'invalid run.json')
            }

            runs.push({ id, revision, status: record.value.status })
        }

        return runs
    })

const invalidStage = (stage: string) => stateError('validate-stage', undefined, `invalid stage ${stage}`)

export const makeGitRunState = (repository: string, stage: string): Layer.Layer<RunState> => {
    if (!isWorkItemId(stage)) {
        return Layer.succeed(RunState, {
            load: () => Effect.fail(invalidStage(stage)),
            save: () => Effect.fail(invalidStage(stage)),
            list: Effect.fail(invalidStage(stage)),
        })
    }

    const namespace = runReferencePrefixes(stage)

    return Layer.succeed(RunState, {
        namespace: stage,
        load: load(repository, namespace),
        save: save(repository, namespace),
        list: list(repository, namespace),
    })
}

export { makeGitBenchmarks } from './benchmarks.ts'
export { makeGitScores } from './scores.ts'
export { makeGitTelemetry } from './telemetry.ts'
export { makeGitTranscripts } from './transcripts.ts'
