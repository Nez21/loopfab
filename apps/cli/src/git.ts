import { execFile } from 'node:child_process'

import { Effect } from 'effect'

export interface GitResult {
    readonly code: number
    readonly stdout: string
}

interface GitBytes {
    readonly code: number
    readonly stdout: Buffer
}

export const gitBytes = (cwd: string, args: readonly string[]): Effect.Effect<GitBytes> =>
    Effect.callback<GitBytes>((resume, signal) => {
        execFile(
            'git',
            ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args],
            { cwd, signal, encoding: 'buffer', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } },
            (error, stdout) => {
                if (error === null) {
                    resume(Effect.succeed({ code: 0, stdout }))
                } else if (typeof error.code === 'number') {
                    resume(Effect.succeed({ code: error.code, stdout }))
                } else {
                    resume(Effect.succeed({ code: -1, stdout }))
                }
            },
        )
    })

export const git = (cwd: string, args: readonly string[]): Effect.Effect<GitResult> =>
    gitBytes(cwd, args).pipe(Effect.map(({ code, stdout }) => ({ code, stdout: stdout.toString('utf8') })))
