import { execFile } from 'node:child_process'

import { RunStateError } from '@loopfab/contracts'
import { Effect } from 'effect'

const MAX_OUTPUT_BYTES = 64 * 1024 * 1024
const MAX_DETAIL_LENGTH = 2000
const GIT_ENV = {
    PATH: process.env['PATH'],
    LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_GRAFT_FILE: '/dev/null',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'loopfab',
    GIT_AUTHOR_EMAIL: 'loopfab@loopfab.invalid',
    GIT_COMMITTER_NAME: 'loopfab',
    GIT_COMMITTER_EMAIL: 'loopfab@loopfab.invalid',
}

export interface GitResult {
    readonly code: number
    readonly stdout: Buffer
    readonly stderr: Buffer
}

export interface GitOptions {
    readonly input?: Buffer | string
    readonly env?: Readonly<Record<string, string>>
    readonly maxOutputBytes?: number
}

export const stateError = (operation: string, id: string | undefined, detail?: string): RunStateError => {
    const trimmed = detail?.trimEnd()

    return new RunStateError({
        operation,
        ...(id !== undefined && { id }),
        ...(trimmed !== undefined && trimmed !== '' && { detail: trimmed.slice(-MAX_DETAIL_LENGTH) }),
    })
}

export const runGit = (
    repository: string,
    operation: string,
    id: string | undefined,
    args: readonly string[],
    options?: GitOptions,
): Effect.Effect<GitResult, RunStateError> =>
    Effect.tryPromise({
        try: (signal) => {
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
                    ...args,
                ],
                {
                    cwd: repository,
                    signal,
                    env: { ...GIT_ENV, ...options?.env },
                    encoding: 'buffer',
                    timeout: 60_000,
                    killSignal: 'SIGKILL',
                    maxBuffer: options?.maxOutputBytes ?? MAX_OUTPUT_BYTES,
                },
                (error, stdout, stderr) => {
                    if (error === null) {
                        resolve({ code: 0, stdout, stderr })
                    } else if (typeof error.code === 'number') {
                        resolve({ code: error.code, stdout, stderr })
                    } else {
                        reject(error)
                    }
                },
            )
            child.stdin?.on('error', () => {})
            child.stdin?.end(options?.input)

            return promise
        },
        catch: (error) => stateError(operation, id, error instanceof Error ? error.message : undefined),
    })

export const git = Effect.fnUntraced(function* (
    repository: string,
    operation: string,
    id: string | undefined,
    args: readonly string[],
    options?: GitOptions,
) {
    const result = yield* runGit(repository, operation, id, args, options)

    if (result.code !== 0) {
        return yield* stateError(operation, id, result.stderr.toString('utf8'))
    }

    return result.stdout
})
