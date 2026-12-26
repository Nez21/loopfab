import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { Effect, Redacted, Stream } from 'effect'

import { SandboxLive } from '../microsandbox.ts'
import { exportFolder, stopGuestProcesses } from '../output.ts'
import { Sandbox } from '../sandbox.ts'
import { cloneWorkspace, commitWorkspace, exportBundle } from '../workspace.ts'

const isEnabled = process.env['LOOPFAB_SANDBOX_SMOKE'] === '1'
const image = process.env['LOOPFAB_SANDBOX_SMOKE_IMAGE'] ?? ''
const netHost = process.env['LOOPFAB_SANDBOX_SMOKE_NET'] || undefined
const echoUrl = (netHost && process.env['LOOPFAB_SANDBOX_SMOKE_ECHO_URL']) || undefined
const echoHost = echoUrl === undefined ? undefined : new URL(echoUrl).hostname
const secretHost = echoHost ?? netHost
const dnsServer = (netHost && process.env['LOOPFAB_SANDBOX_SMOKE_DNS']) || undefined
const shouldAllowPrivateAnswers = process.env['LOOPFAB_SANDBOX_SMOKE_DNS_ALLOW_PRIVATE'] === '1'
const REAL_SECRET = 'loopfab-smoke-not-a-real-secret'
const SANDBOX_CA = '/usr/local/share/ca-certificates/microsandbox-ca.crt'

const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        env: {
            PATH: process.env['PATH'],
            GIT_CONFIG_NOSYSTEM: '1',
            GIT_CONFIG_GLOBAL: '/dev/null',
            GIT_AUTHOR_NAME: 't',
            GIT_AUTHOR_EMAIL: 't@example.test',
            GIT_COMMITTER_NAME: 't',
            GIT_COMMITTER_EMAIL: 't@example.test',
        },
    }).trim()

describe.skipIf(!isEnabled)('microsandbox smoke', () => {
    it.live(
        'boots, isolates mounts, runs the clone → commit → bundle round trip, and cleans up',
        (context) =>
            Effect.gen(function* () {
                if (echoUrl === undefined && process.env['LOOPFAB_SANDBOX_SMOKE_ECHO_URL']) {
                    throw new Error('LOOPFAB_SANDBOX_SMOKE_ECHO_URL needs LOOPFAB_SANDBOX_SMOKE_NET')
                }

                if (dnsServer === undefined && process.env['LOOPFAB_SANDBOX_SMOKE_DNS']) {
                    throw new Error('LOOPFAB_SANDBOX_SMOKE_DNS needs LOOPFAB_SANDBOX_SMOKE_NET')
                }

                if (shouldAllowPrivateAnswers && dnsServer === undefined) {
                    throw new Error('LOOPFAB_SANDBOX_SMOKE_DNS_ALLOW_PRIVATE needs LOOPFAB_SANDBOX_SMOKE_DNS')
                }

                const root = mkdtempSync(join(tmpdir(), 'loopfab-smoke-'))
                context.onTestFinished(() => rmSync(root, { recursive: true, force: true }))

                const source = join(root, 'source')
                const outDirectory = join(root, 'out')
                execFileSync('mkdir', ['-p', source, outDirectory])
                git(source, 'init', '-q', '-b', 'main')
                git(source, 'commit', '-q', '--allow-empty', '-m', 'base')
                const base = git(source, 'rev-parse', 'HEAD')

                const sandbox = yield* Sandbox
                yield* sandbox.preflight

                const name = yield* Effect.scoped(
                    Effect.gen(function* () {
                        const vm = yield* sandbox.create({
                            label: 'smoke',
                            image,
                            mounts: [
                                { host: source, guest: '/source' },
                                { host: outDirectory, guest: '/out', writable: true },
                            ],
                            allow: [netHost, echoHost]
                                .filter((host) => host !== undefined)
                                .map((host) => ({ host, port: 443 })),
                            ...(secretHost !== undefined && {
                                secret: {
                                    env: 'SMOKE_TOKEN',
                                    value: Redacted.make(REAL_SECRET),
                                    host: secretHost,
                                    headers: ['authorization'],
                                },
                            }),
                            ...(dnsServer !== undefined && {
                                dns: { nameservers: [dnsServer], rebindProtection: !shouldAllowPrivateAnswers },
                            }),
                        })

                        const decoder = new TextDecoder()
                        const events = yield* Stream.runCollect(
                            vm.execStream({ cmd: 'sh', args: ['-c', 'echo a; echo b >&2; echo c; exit 3'] }),
                        )
                        const text = (tag: 'Stdout' | 'Stderr') =>
                            events.flatMap((event) => (event._tag === tag ? [decoder.decode(event.data)] : [])).join('')
                        expect(text('Stdout')).toBe('a\nc\n')
                        expect(text('Stderr')).toBe('b\n')
                        expect(events.at(-1)).toEqual({ _tag: 'Exit', code: 3 })
                        expect(events.filter((event) => event._tag === 'Exit')).toHaveLength(1)

                        const started = Date.now()
                        yield* Stream.runCollect(
                            Stream.take(vm.execStream({ cmd: 'sh', args: ['-c', 'echo tick; sleep 120'] }), 1),
                        )
                        expect(Date.now() - started).toBeLessThan(60_000)
                        expect(
                            (yield* vm.exec({
                                cmd: 'sh',
                                args: ['-c', 'pgrep -f "slee[p] 120" || true'],
                            })).stdout.trim(),
                        ).toBe('')

                        const https = (host: string) =>
                            vm
                                .exec({
                                    cmd: 'wget',
                                    args: ['-q', '-T', '10', '-O', '/dev/null', `https://${host}/`],
                                    timeoutMs: 30_000,
                                })
                                // wget exits 8 when the server answers with an error status, which still means the request got through.
                                .pipe(Effect.map((result) => result.exitCode === 0 || result.exitCode === 8))
                        const resolves = (host: string) =>
                            vm
                                .exec({ cmd: 'getent', args: ['hosts', host] })
                                .pipe(Effect.map((result) => result.exitCode === 0))

                        expect(yield* https('example.com')).toBe(false)
                        expect(yield* resolves('example.com')).toBe(false)

                        const readOnly = yield* vm.exec({ cmd: 'sh', args: ['-c', 'touch /source/x'] })
                        expect(readOnly.exitCode).not.toBe(0)

                        yield* vm.exec({ cmd: 'sh', args: ['-c', 'echo out > /out/probe.txt'] })
                        expect(readFileSync(join(outDirectory, 'probe.txt'), 'utf8')).toBe('out\n')

                        yield* cloneWorkspace(vm, base)
                        yield* vm.exec({ cmd: 'sh', args: ['-c', 'echo hi > /work/hello.txt'] })

                        const result = yield* commitWorkspace(vm, base, 'smoke', {
                            name: 'loopfab',
                            email: 'bot@loopfab.invalid',
                            timestamp: 1_764_000_000,
                        })

                        if (result._tag !== 'Committed') {
                            throw new Error('expected a commit')
                        }

                        const bundle = yield* exportBundle(vm, {
                            base,
                            commit: result.commit,
                            ref: 'refs/loopfab/candidate',
                            hostPath: join(root, 'got', 'smoke.bundle'),
                        })

                        expect(git(source, 'bundle', 'list-heads', bundle.hostPath)).toBe(
                            `${result.commit} refs/loopfab/candidate`,
                        )

                        if (netHost !== undefined) {
                            expect(yield* https(netHost)).toBe(true)

                            const seen = yield* vm.exec({ cmd: 'printenv', args: ['SMOKE_TOKEN'] })
                            expect(seen.stdout).not.toContain(REAL_SECRET)
                            expect(seen.stdout.trim()).not.toBe('')

                            const search = yield* vm.exec({
                                cmd: 'sh',
                                args: ['-c', 'find / -xdev -type f -exec grep -lF -- "$1" {} +', 'sh', REAL_SECRET],
                                timeoutMs: 120_000,
                            })
                            expect(search.stdout).toBe('')
                            expect(search.exitCode).toBe(1)

                            const trace = yield* vm.exec({
                                cmd: 'sh',
                                args: [
                                    '-c',
                                    'mkdir -p /tmp/no-ca && git -c http.sslCAInfo="$1" -c http.sslCAPath=/tmp/no-ca ls-remote "https://$2/" 2>&1',
                                    'sh',
                                    SANDBOX_CA,
                                    netHost,
                                ],
                                env: { GIT_TRACE_CURL: '1', GIT_TERMINAL_PROMPT: '0' },
                                timeoutMs: 60_000,
                            })
                            expect(trace.stdout).toMatch(/<= Recv header: HTTP\//)
                            expect(trace.stdout).not.toMatch(/SSL certificate (problem|OpenSSL verify result)/)
                        }

                        yield* vm.exec({
                            cmd: 'sh',
                            args: [
                                '-c',
                                'mkdir -p /artifacts/notes && echo report > /artifacts/r.md && echo n > /artifacts/notes/n.txt && ln -s r.md /artifacts/link',
                            ],
                        })
                        yield* vm.exec({
                            cmd: 'sh',
                            args: ['-c', '(while :; do echo x >> /tmp/writer.log; sleep 0.05; done) >/dev/null 2>&1 &'],
                        })
                        const size = () =>
                            vm
                                .exec({ cmd: 'sh', args: ['-c', 'wc -c < /tmp/writer.log'] })
                                .pipe(Effect.map((result) => Number(result.stdout.trim())))
                        yield* Effect.sleep('300 millis')
                        expect(yield* size()).toBeGreaterThan(0)

                        yield* stopGuestProcesses(vm)
                        const stoppedAt = yield* size()
                        yield* Effect.sleep('500 millis')
                        expect(yield* size()).toBe(stoppedAt)

                        const rejected = yield* Effect.flip(
                            exportFolder(vm, { guestDirectory: '/artifacts', hostDirectory: join(root, 'rejected') }),
                        )
                        expect(rejected).toMatchObject({ _tag: 'ExportRejected', reason: 'symlink' })

                        yield* vm.exec({ cmd: 'rm', args: ['/artifacts/link'] })
                        const exported = yield* exportFolder(vm, {
                            guestDirectory: '/artifacts',
                            hostDirectory: join(root, 'review'),
                        })
                        expect(exported.files).toBe(2)
                        expect(readFileSync(join(root, 'review', 'notes', 'n.txt'), 'utf8')).toBe('n\n')

                        if (echoUrl !== undefined) {
                            const echoed = yield* vm.exec({
                                cmd: 'sh',
                                args: [
                                    '-c',
                                    'wget -q -T 20 -O - --header "Authorization: Bearer $SMOKE_TOKEN" "$1"',
                                    'sh',
                                    echoUrl,
                                ],
                                timeoutMs: 60_000,
                            })
                            expect(echoed.exitCode).toBe(0)
                            expect(echoed.stdout).toContain(REAL_SECRET)

                            const elsewhere = yield* vm.exec({
                                cmd: 'sh',
                                args: ['-c', 'wget -q -T 20 -O - --header "X-Copy: $SMOKE_TOKEN" "$1"', 'sh', echoUrl],
                                timeoutMs: 60_000,
                            })
                            expect(elsewhere.stdout).toContain('$MSB_SMOKE_TOKEN')
                            expect(elsewhere.stdout).not.toContain(REAL_SECRET)
                        }

                        return vm.name
                    }),
                )

                const { Sandbox: MicroSandbox } = yield* Effect.promise(() => import('microsandbox'))
                const left = yield* Effect.promise(() => MicroSandbox.list())

                expect(JSON.stringify(left)).not.toContain(name)
            }).pipe(Effect.provide(SandboxLive)),
        300_000,
    )
})
