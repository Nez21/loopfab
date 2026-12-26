import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join, matchesGlob } from 'node:path'

import {
    BASE_REF,
    fetchArgs,
    fromNode,
    fromSandbox,
    git,
    initBare,
    makeCommit,
    reportCheck,
    stageFailure,
} from '@loopfab/attempt'
import type { CheckResult, CommitInput } from '@loopfab/attempt'
import { applyDelta, deltaMount, prepareDependencies } from '@loopfab/dependencies'
import type { DependencyInput, PreparedDependencies } from '@loopfab/dependencies'
import { Sandbox, WORK, SOURCE, cloneWorkspace, exportFile } from '@loopfab/sandbox'
import { Effect, Option } from 'effect'

import { failuresWithoutToken, hasFailingCase, readJunit, resultsByToken } from './junit.ts'
import type { TestCase } from './junit.ts'
import type { AcceptanceFile, AcceptanceSettings } from './model.ts'
import type { RunResults } from './verdict.ts'

const JUNIT = '/tmp/loopfab-junit.xml'
const MAX_JUNIT_BYTES = 4 * 1024 * 1024
const MAX_OUTPUT_BYTES = 64 * 1024

export const overlayTree = Effect.fnUntraced(function* (
    directory: string,
    source: string,
    commit: string,
    files: readonly AcceptanceFile[],
    removed: readonly AcceptanceFile[] = [],
) {
    const env = { GIT_INDEX_FILE: join(directory, `overlay-${randomUUID()}.index`) }
    yield* git('scratch', source, 'read-overlay-base', ['read-tree', commit], { env })
    yield* git('scratch', source, 'add-acceptance-files', ['update-index', '--add', '-z', '--index-info'], {
        env,
        input: Buffer.from(
            [
                ...removed.map((file) => `0 ${NO_BLOB}\t${file.path}\0`),
                ...files.map((file) => `${file.mode} ${file.blob}\t${file.path}\0`),
            ].join(''),
        ),
    })

    return (yield* git('scratch', source, 'write-overlay-tree', ['write-tree'], { env })).toString('utf8').trim()
})

const NO_BLOB = '0'.repeat(40)

const TREE_ENTRY = /^(\d+) blob ([\da-f]+)\t(.+)$/su

export const earlierTests = Effect.fnUntraced(function* (
    source: string,
    head: string,
    patterns: readonly string[],
    added: readonly AcceptanceFile[],
) {
    const output = yield* git('check', source, 'list-earlier-tests', ['ls-tree', '-r', '-z', '--full-tree', head])
    const fresh = new Set(added.map((file) => file.path))

    return output
        .toString('utf8')
        .split('\0')
        .flatMap((entry): AcceptanceFile[] => {
            const match = TREE_ENTRY.exec(entry)

            if (match === null) {
                return []
            }

            const [, mode = '', blob = '', path = ''] = match

            return fresh.has(path) || patterns.every((pattern) => !matchesGlob(path, pattern))
                ? []
                : [{ path, mode, blob }]
        })
})

export const retiredTests = Effect.fnUntraced(function* (
    source: string,
    head: string,
    patterns: readonly string[],
    tokens: readonly string[],
) {
    if (tokens.length === 0) {
        return []
    }

    const earlier = yield* earlierTests(source, head, patterns, [])
    const retired: AcceptanceFile[] = []

    for (const file of earlier) {
        const text = (yield* git('check', source, 'read-earlier-test', ['cat-file', 'blob', file.blob])).toString(
            'utf8',
        )

        if (tokens.some((token) => text.includes(`[${token}]`))) {
            retired.push(file)
        }
    }

    return retired
})

interface TestRun {
    readonly check: CheckResult
    readonly junit?: string
    readonly results: RunResults
    readonly failures: readonly TestCase[]
}

const resultsOf = (check: CheckResult, junit: string | undefined): RunResults => {
    if (check._tag === 'timed-out') {
        return { _tag: 'blocked', detail: `the tests timed out after ${check.timeoutMs} ms` }
    }

    if (junit === undefined) {
        return { _tag: 'blocked', detail: 'the tests wrote no JUnit file' }
    }

    const cases = readJunit(junit)

    if (cases === undefined) {
        return { _tag: 'blocked', detail: 'the JUnit file could not be read' }
    }

    if (check.exitCode !== 0 && !hasFailingCase(cases)) {
        return { _tag: 'blocked', detail: `the tests exited ${check.exitCode} without a failing test` }
    }

    return { _tag: 'ran', results: resultsByToken(cases) }
}

const FETCH_DETAIL_BYTES = 2000

const NO_FILES: TestRun = {
    check: { _tag: 'exited', exitCode: 0, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false },
    results: { _tag: 'ran', results: new Map() },
    failures: [],
}

const READS_AS_OPTION = /^-|\s/

const refusePath = (path: string): TestRun => ({
    ...NO_FILES,
    results: {
        _tag: 'blocked',
        detail: `the runner could read the path ${JSON.stringify(path)} as an option; it starts with "-" or has whitespace`,
    },
})

const fetchFailure = (prepared: Extract<PreparedDependencies, { _tag: 'failed' }>, timeoutMs: number): TestRun => {
    const ended = prepared.timedOut ? `timed out after ${timeoutMs} ms` : `exited ${prepared.exitCode}`
    const output = prepared.stderr.trim() === '' ? prepared.stdout : prepared.stderr

    return {
        check: prepared.timedOut
            ? { _tag: 'timed-out', timeoutMs, stdout: prepared.stdout, stderr: prepared.stderr }
            : {
                  _tag: 'exited',
                  exitCode: prepared.exitCode,
                  stdout: prepared.stdout,
                  stderr: prepared.stderr,
                  stdoutTruncated: false,
                  stderrTruncated: false,
              },
        results: {
            _tag: 'blocked',
            detail: `the dependency fetch \`${prepared.command}\` ${ended}: ${output.trim().slice(-FETCH_DETAIL_BYTES)}`,
        },
        failures: [],
    }
}

const fetchDelta = (dependencies: DependencyInput, image: string, source: string, commit: string) =>
    prepareDependencies(dependencies, image, source, commit).pipe(
        Effect.mapError((error) =>
            stageFailure('check', 'fetch-dependencies', {
                detail: error.message === '' ? error._tag : `${error._tag}: ${error.message}`,
            }),
        ),
    )

export const runTests = Effect.fnUntraced(function* (
    input: CommitInput & {
        readonly checkImage: string
        readonly acceptance: AcceptanceSettings
        readonly dependencies: Option.Option<DependencyInput>
    },
    label: 'base' | 'head' | 'regression',
    directory: string,
    source: string,
    tree: string,
    files: readonly AcceptanceFile[],
) {
    if (files.length === 0) {
        return NO_FILES
    }

    const unsafe = files.find((file) => READS_AS_OPTION.test(file.path))

    if (unsafe !== undefined) {
        return refusePath(unsafe.path)
    }

    const commit = yield* makeCommit('check', input, source, tree, 'loopfab acceptance run')
    const runId = randomUUID()
    const hostPath = join(directory, `junit-${label}-${runId}.xml`)
    const runSource = join(directory, `run-${runId}.git`)
    yield* initBare(directory, runSource, input.base)
    yield* git('check', runSource, 'seed-run-source', fetchArgs(source, `${commit}:${BASE_REF}`))
    yield* git('check', runSource, 'select-run-snapshot', ['symbolic-ref', 'HEAD', BASE_REF])
    const prepared = Option.isSome(input.dependencies)
        ? yield* fetchDelta(input.dependencies.value, input.checkImage, runSource, commit)
        : undefined

    if (prepared?._tag === 'failed') {
        return fetchFailure(prepared, Option.getOrThrow(input.dependencies).settings.fetch.timeoutMs)
    }

    const delta = prepared?.delta
    const { exported, ...check } = yield* Effect.scoped(
        reportCheck(
            `verify-${label}`,
            Effect.gen(function* () {
                const sandbox = yield* Sandbox
                const vm = yield* sandbox
                    .create({
                        label: `verify-${label}`,
                        image: input.checkImage,
                        mounts: [
                            { host: runSource, guest: SOURCE },
                            ...(delta === undefined ? [] : [deltaMount(delta)]),
                        ],
                        ...input.acceptance.resources,
                    })
                    .pipe(Effect.mapError(fromSandbox('check', 'create-vm')))
                yield* cloneWorkspace(vm, commit).pipe(Effect.mapError(fromSandbox('check', 'clone-workspace')))

                if (delta !== undefined) {
                    yield* applyDelta(vm, delta).pipe(
                        Effect.mapError((failure) =>
                            failure._tag === 'ApplyFailed'
                                ? stageFailure('check', 'apply-dependencies', {
                                      exitCode: failure.exitCode,
                                      detail: failure.stderr,
                                  })
                                : fromSandbox('check', 'apply-dependencies')(failure),
                        ),
                    )
                }

                const result = yield* vm
                    .exec({
                        cmd: 'sh',
                        args: ['-c', input.acceptance.command],
                        cwd: WORK,
                        env: {
                            LOOPFAB_TEST_FILES: files.map((file) => file.path).join(' '),
                            LOOPFAB_JUNIT: JUNIT,
                        },
                        timeoutMs: input.acceptance.timeoutMs,
                        maxOutputBytes: MAX_OUTPUT_BYTES,
                    })
                    .pipe(
                        Effect.map((result): CheckResult => ({ _tag: 'exited', ...result })),
                        Effect.catchTags({
                            CommandTimeout: ({ timeoutMs, stdout, stderr }) =>
                                Effect.succeed<CheckResult>({ _tag: 'timed-out', timeoutMs, stdout, stderr }),
                            RuntimeFailure: (failure) => Effect.fail(fromSandbox('check', 'run-tests')(failure)),
                        }),
                    )
                const exported = yield* exportFile(vm, { guestPath: JUNIT, hostPath, maxBytes: MAX_JUNIT_BYTES }).pipe(
                    Effect.as(true),
                    Effect.catch(() => Effect.succeed(false)),
                )

                return { ...result, exported }
            }),
            runId,
        ),
    )
    const junit = exported
        ? yield* Effect.tryPromise({
              try: () => readFile(hostPath, 'utf8'),
              catch: fromNode('check', 'read-junit'),
          })
        : undefined

    return {
        check,
        results: resultsOf(check, junit),
        failures: failuresWithoutToken((junit === undefined ? undefined : readJunit(junit)) ?? []),
        ...(junit !== undefined && { junit }),
    } satisfies TestRun
})
