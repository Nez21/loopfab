import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect, Option } from 'effect'

import { buildFailure, fromNode } from './failure.ts'
import type { BuildFailure } from './model.ts'

export const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
export const BASE_REF = 'refs/heads/base'
export const CANDIDATE_REF = 'refs/heads/loopfab-candidate'
const CHECKPOINT_REF = 'refs/heads/checkpoint'
const HOST_GIT_LIMIT = 32 * 1024 * 1024
const GIT_ENV = {
    PATH: process.env['PATH'],
    LC_ALL: 'C',
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_GRAFT_FILE: '/dev/null',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
}

interface GitResult {
    readonly code: number
    readonly output: Buffer
    readonly stderr: Buffer
}

export const runGit = (
    phase: BuildFailure['phase'],
    cwd: string,
    operation: string,
    args: readonly string[],
    options?: { readonly input?: Buffer; readonly env?: Readonly<Record<string, string>> },
): Effect.Effect<GitResult, BuildFailure> =>
    Effect.tryPromise({
        try: () => {
            const { promise, resolve, reject } = Promise.withResolvers<GitResult>()
            const child = execFile(
                'git',
                [
                    '--no-pager',
                    '--no-replace-objects',
                    '--no-lazy-fetch',
                    '-c',
                    'core.hooksPath=/dev/null',
                    '-c',
                    'core.fsmonitor=false',
                    '-c',
                    'maintenance.auto=false',
                    '-c',
                    'fetch.recurseSubmodules=false',
                    ...args,
                ],
                {
                    cwd,
                    env: { ...GIT_ENV, ...options?.env },
                    encoding: 'buffer',
                    timeout: 60_000,
                    killSignal: 'SIGKILL',
                    maxBuffer: HOST_GIT_LIMIT,
                },
                (error, output, stderr) => {
                    if (error === null) {
                        resolve({ code: 0, output, stderr })
                    } else if (typeof error.code === 'number') {
                        resolve({ code: error.code, output, stderr })
                    } else {
                        reject(error)
                    }
                },
            )
            child.stdin?.on('error', () => {})
            child.stdin?.end(options?.input)

            return promise
        },
        catch: fromNode(phase, operation),
    }).pipe(Effect.uninterruptible)

export const git = Effect.fnUntraced(function* (
    phase: BuildFailure['phase'],
    cwd: string,
    operation: string,
    args: readonly string[],
    options?: { readonly input?: Buffer; readonly env?: Readonly<Record<string, string>> },
) {
    const result = yield* runGit(phase, cwd, operation, args, options)

    if (result.code !== 0) {
        return yield* buildFailure(phase, operation, {
            exitCode: result.code,
            detail: result.stderr.toString('utf8'),
        })
    }

    return result.output
})

export const scratchDirectory = Effect.acquireRelease(
    Effect.tryPromise({
        try: () => mkdtemp(join(tmpdir(), 'loopfab-build-')),
        catch: fromNode('scratch', 'create-directory'),
    }),
    (path) =>
        Effect.tryPromise(() => rm(path, { recursive: true, force: true })).pipe(
            Effect.catch(() => Effect.logWarning('Could not remove build scratch directory')),
        ),
)

export const initBare = Effect.fnUntraced(function* (directory: string, path: string, base: string) {
    yield* git('scratch', directory, 'init-bare', [
        'init',
        '--bare',
        '--template=',
        `--object-format=${base.length === 40 ? 'sha1' : 'sha256'}`,
        path,
    ])
})

export const fetchArgs = (source: string, refspec: string) => [
    'fetch',
    '--no-tags',
    '--no-write-fetch-head',
    '--no-auto-maintenance',
    '--no-recurse-submodules',
    '--',
    source,
    refspec,
]

export const seedSource = Effect.fnUntraced(function* (
    directory: string,
    repository: string,
    base: string,
    checkpoint: Option.Option<string> = Option.none(),
) {
    const resolved = yield* git('input', repository, 'resolve-base', ['rev-parse', '--verify', base + '^{commit}'])

    if (resolved.toString('utf8').trim() !== base) {
        return yield* buildFailure('input', 'resolve-base')
    }

    const source = join(directory, 'source.git')
    yield* initBare(directory, source, base)
    yield* git('scratch', source, 'seed-base', fetchArgs(repository, `${base}:${BASE_REF}`))
    yield* git('scratch', source, 'select-base', ['symbolic-ref', 'HEAD', BASE_REF])

    if (Option.isSome(checkpoint)) {
        yield* git('scratch', source, 'seed-checkpoint', fetchArgs(repository, `${checkpoint.value}:${CHECKPOINT_REF}`))
    }

    return source
})
