import { spawnSync } from 'node:child_process'
import { createReadStream, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import type { Stats } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect, Stream } from 'effect'
import type { TestContext } from 'vitest'

import { RuntimeFailure } from '../errors.ts'
import type { Command, ExecResult, GuestEntry, Vm, VmMount } from '../sandbox.ts'

const GUEST = /(^|[=^:\s])(\/source|\/work|\/out|\/artifacts|\/tmp\/loopfab)(?=\/|$|\s)/g

const entryKind = (stats: Stats): GuestEntry['kind'] => {
    if (stats.isSymbolicLink()) {
        return 'symlink'
    }

    if (stats.isDirectory()) {
        return 'directory'
    }

    return stats.isFile() ? 'file' : 'other'
}

const isKillEveryProcessCommand = (command: Command) =>
    [command.cmd, ...(command.args ?? [])].join(' ').includes('kill -KILL -1')

export const makeHostVm = (context: TestContext) => {
    const root = mkdtempSync(join(tmpdir(), 'loopfab-ws-'))
    context.onTestFinished(() => rmSync(root, { recursive: true, force: true }))

    const host = (guest: string) => join(root, guest)
    mkdirSync(host('/source'))

    const rewrite = (text: string) =>
        text.replaceAll(GUEST, (_, lead: string, guest: string) => `${lead}${host(guest)}`)

    const run = (command: Command): ExecResult => {
        if (isKillEveryProcessCommand(command)) {
            stopped.push(command)

            return { exitCode: 0, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false }
        }

        const env = Object.fromEntries(Object.entries(command.env ?? {}).map(([key, value]) => [key, rewrite(value)]))
        const result = spawnSync(
            rewrite(command.cmd),
            (command.args ?? []).map((argument) => rewrite(argument)),
            {
                cwd: command.cwd === undefined ? root : rewrite(command.cwd),
                env: { PATH: process.env['PATH'], HOME: root, ...env },
                encoding: 'utf8',
            },
        )

        return {
            exitCode: result.status ?? 1,
            stdout: result.stdout,
            stderr: result.stderr,
            stdoutTruncated: false,
            stderrTruncated: false,
        }
    }

    const stopped: Command[] = []
    const mounts: VmMount[] = [{ host: host('/source'), guest: '/source', writable: false }]

    const vm: Vm = {
        name: 'host-test',
        mounts,
        exec: (command) => Effect.sync(() => run(command)),
        execStream: () => Stream.die('not used by workspace tests'),
        execStreamWithStdin: () => Effect.die('not used by workspace tests'),
        listDirectory: (path) =>
            Effect.try({
                try: () =>
                    readdirSync(host(path)).map((name) => {
                        const stat = lstatSync(join(host(path), name))
                        const kind = entryKind(stat)

                        return { name, kind, size: stat.size } as const
                    }),
                catch: (error) => new RuntimeFailure({ vm: 'host-test', message: String(error) }),
            }),
        readFile: (path) =>
            Stream.fromAsyncIterable(
                createReadStream(host(path)) as AsyncIterable<Uint8Array>,
                (error) => new RuntimeFailure({ vm: 'host-test', message: String(error) }),
            ),
    }

    const runShell = (guest: string, script: string) => {
        const result = spawnSync('sh', ['-ec', script], {
            cwd: host(guest),
            env: {
                PATH: process.env['PATH'],
                HOME: root,
                GIT_CONFIG_NOSYSTEM: '1',
                GIT_CONFIG_GLOBAL: '/dev/null',
                GIT_AUTHOR_NAME: 't',
                GIT_AUTHOR_EMAIL: 't@example.test',
                GIT_COMMITTER_NAME: 't',
                GIT_COMMITTER_EMAIL: 't@example.test',
            },
            encoding: 'utf8',
        })

        if (result.status !== 0) {
            throw new Error(`sh failed (${result.status}): ${script}\n${result.stderr}`)
        }

        return result.stdout.trim()
    }

    return { vm, root, host, runShell, stopped }
}
