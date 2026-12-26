import { describe, expect, it } from '@effect/vitest'
import { Effect, Exit, Fiber, Redacted, Stream } from 'effect'

import { makeSandbox } from '../core.ts'
import type { SandboxSpec } from '../spec.ts'

import { stderrEvent, exit, makeFakeSdk, stdoutEvent } from './fake-sdk.ts'
import type { FakeSdkOptions } from './fake-sdk.ts'

const SPEC: SandboxSpec = { label: 'unit', image: 'alpine:3', allowUnpinned: true }
const fast = { stopTimeoutMs: 20, killTimeoutMs: 20 }

const setup = (options: FakeSdkOptions = {}) => {
    const fake = makeFakeSdk(options)

    return { ...fake, sandbox: makeSandbox(fake.sdk, fast) }
}

const decoder = new TextDecoder()

describe('VM lifetime bounded by scope', () => {
    it.effect('Scope ends normally: stop, then remove', () =>
        Effect.gen(function* () {
            const { sandbox, log } = setup()
            const name = yield* Effect.scoped(Effect.map(sandbox.create(SPEC), (vm) => vm.name))

            expect(log).toEqual([`create ${name}`, 'stop', `remove ${name}`])
        }),
    )

    it.live('Scope fails or is interrupted: the running command is killed, then the VM removed', () =>
        Effect.gen(function* () {
            const { sandbox, log } = setup({ script: () => [{ kind: 'wait' }] })
            const result = yield* Effect.exit(
                Effect.scoped(
                    Effect.gen(function* () {
                        const vm = yield* sandbox.create(SPEC)

                        yield* vm.exec({ cmd: 'sleep', args: ['100'] }).pipe(Effect.timeout('20 millis'))
                    }),
                ),
            )

            expect(Exit.isFailure(result)).toBe(true)
            expect(log.slice(1)).toEqual([
                'exec sleep 100',
                'kill-exec sleep',
                'stop',
                expect.stringMatching(/^remove /),
            ])
        }),
    )

    it.live('Stop hangs: force-kill, then remove', () =>
        Effect.gen(function* () {
            const { sandbox, log } = setup({ stop: 'hang' })

            yield* Effect.scoped(sandbox.create(SPEC))

            expect(log.slice(1)).toEqual(['stop', 'kill-vm', expect.stringMatching(/^remove /)])
        }),
    )

    it.effect('stop failure falls back to kill', () =>
        Effect.gen(function* () {
            const { sandbox, log } = setup({ stop: 'fail' })

            yield* Effect.scoped(sandbox.create(SPEC))

            expect(log.slice(1)).toEqual(['stop', 'kill-vm', expect.stringMatching(/^remove /)])
        }),
    )

    it.effect('a failed create is CreateFailed and leaves no VM record', () =>
        Effect.gen(function* () {
            const { sandbox, log } = setup({ createError: 'image pull failed' })
            const error = yield* Effect.flip(Effect.scoped(sandbox.create(SPEC)))

            expect(error._tag).toBe('CreateFailed')
            expect(error.message).toBe('image pull failed')
            expect(log).toEqual([expect.stringMatching(/^create /), expect.stringMatching(/^remove /)])
        }),
    )

    it.effect('an invalid spec never reaches the SDK', () =>
        Effect.gen(function* () {
            const { sandbox, log } = setup()
            const error = yield* Effect.flip(Effect.scoped(sandbox.create({ label: 'unit', image: 'alpine:3' })))

            expect(error._tag).toBe('InvalidSpec')
            expect(log).toEqual([])
        }),
    )
})

describe('guest DNS settings', () => {
    it.effect('reach the SDK config only when set', () =>
        Effect.gen(function* () {
            const { sandbox, configs } = setup()
            const allow = [{ host: 'gateway.internal', port: 443 }]
            yield* Effect.scoped(sandbox.create({ ...SPEC, allow }))
            yield* Effect.scoped(
                sandbox.create({ ...SPEC, allow, dns: { nameservers: ['100.100.100.100'], rebindProtection: false } }),
            )

            expect(configs[0]?.dns).toBeUndefined()
            expect(configs[1]?.dns).toEqual({ nameservers: ['100.100.100.100'], rebindProtection: false })
        }),
    )
})

describe('secret handling', () => {
    it.effect('the real value reaches only the SDK, and never an error message', () =>
        Effect.gen(function* () {
            const { sandbox, configs } = setup({ createError: 'auth rejected for sk-live-123' })
            const error = yield* Effect.flip(
                Effect.scoped(
                    sandbox.create({
                        ...SPEC,
                        allow: [{ host: 'gateway.example', port: 443 }],
                        secret: {
                            env: 'OPENAI_API_KEY',
                            value: Redacted.make('sk-live-123'),
                            host: 'gateway.example',
                            headers: ['authorization'],
                        },
                    }),
                ),
            )

            expect(configs[0]?.secret).toEqual({
                env: 'OPENAI_API_KEY',
                value: 'sk-live-123',
                host: 'gateway.example',
                headers: ['authorization'],
            })
            expect(error.message).toBe('auth rejected for <redacted>')
        }),
    )
})

describe('buffered exec', () => {
    it.effect('Non-zero exit is a result, not a failure', () =>
        Effect.gen(function* () {
            const { sandbox } = setup({ script: () => [stdoutEvent('partial'), stderrEvent('boom'), exit(3)] })
            const vm = yield* sandbox.create(SPEC)
            const result = yield* vm.exec({ cmd: 'false' })

            expect(result).toEqual({
                exitCode: 3,
                stdout: 'partial',
                stderr: 'boom',
                stdoutTruncated: false,
                stderrTruncated: false,
            })
        }),
    )

    it.effect('passes args, cwd and env through', () =>
        Effect.gen(function* () {
            let seen: unknown
            const { sandbox } = setup({
                script: (command) => {
                    seen = command

                    return [exit(0)]
                },
            })
            const vm = yield* sandbox.create(SPEC)

            yield* vm.exec({ cmd: 'git', args: ['status'], cwd: '/work', env: { A: '1' } })

            expect(seen).toEqual({ cmd: 'git', args: ['status'], cwd: '/work', env: { A: '1' }, hasStdin: false })
        }),
    )

    it.effect('Output over the cap keeps the first bytes and is marked truncated', () =>
        Effect.gen(function* () {
            const { sandbox } = setup({ script: () => [stdoutEvent('abcdef'), stdoutEvent('ghij'), exit(0)] })
            const vm = yield* sandbox.create(SPEC)
            const result = yield* vm.exec({ cmd: 'yes', maxOutputBytes: 8 })

            expect(result.stdout).toBe('abcdefgh')
            expect(result.stdoutTruncated).toBe(true)
            expect(result.stderrTruncated).toBe(false)
        }),
    )

    it.live('Timeout kills the process and carries the partial output', () =>
        Effect.gen(function* () {
            const { sandbox, log } = setup({ script: () => [stdoutEvent('started\n'), { kind: 'wait' }] })
            const vm = yield* sandbox.create(SPEC)
            const error = yield* Effect.flip(vm.exec({ cmd: 'sleep', args: ['9'], timeoutMs: 30 }))

            expect(error._tag).toBe('CommandTimeout')
            expect(error).toMatchObject({ vm: vm.name, command: 'sleep 9', timeoutMs: 30, stdout: 'started\n' })
            expect(log).toContain('kill-exec sleep')
        }),
    )

    it.effect('Runtime error during exec is RuntimeFailure naming the VM', () =>
        Effect.gen(function* () {
            const { sandbox } = setup({ script: () => [stdoutEvent('x'), { kind: 'fail', message: 'vsock closed' }] })
            const vm = yield* sandbox.create(SPEC)
            const error = yield* Effect.flip(vm.exec({ cmd: 'ls' }))

            expect(error).toMatchObject({ _tag: 'RuntimeFailure', vm: vm.name, message: 'vsock closed' })
        }),
    )

    it.effect('a stream that ends without an exit status is a RuntimeFailure', () =>
        Effect.gen(function* () {
            const { sandbox } = setup({ script: () => [stdoutEvent('x')] })
            const vm = yield* sandbox.create(SPEC)
            const error = yield* Effect.flip(vm.exec({ cmd: 'ls' }))

            expect(error.message).toMatch(/without an exit status/)
        }),
    )
})

describe('streamed exec', () => {
    it.effect('Ordered events end with the exit', () =>
        Effect.gen(function* () {
            const { sandbox, log } = setup({
                script: () => [stdoutEvent('a'), stderrEvent('b'), stdoutEvent('c'), exit(0)],
            })
            const vm = yield* sandbox.create(SPEC)
            const events = yield* Stream.runCollect(vm.execStream({ cmd: 'sh' }))

            expect(
                events.map((event) =>
                    event._tag === 'Exit' ? `exit ${event.code}` : `${event._tag} ${decoder.decode(event.data)}`,
                ),
            ).toEqual(['Stdout a', 'Stderr b', 'Stdout c', 'exit 0'])
            expect(log).not.toContain('kill-exec sh')
        }),
    )

    it.effect('Consumer stops early: the process is killed and the VM stays usable', () =>
        Effect.gen(function* () {
            const { sandbox, log } = setup({
                script: (command) =>
                    command.cmd === 'tail'
                        ? [stdoutEvent('1'), stdoutEvent('2'), { kind: 'wait' }]
                        : [stdoutEvent('ok'), exit(0)],
            })
            const vm = yield* sandbox.create(SPEC)
            const first = yield* Stream.runCollect(Stream.take(vm.execStream({ cmd: 'tail' }), 1))

            expect(first).toHaveLength(1)
            expect(log).toContain('kill-exec tail')
            expect((yield* vm.exec({ cmd: 'echo' })).stdout).toBe('ok')
        }),
    )

    it.live('Startup timeout returns before the SDK and kills a late process handle', () =>
        Effect.gen(function* () {
            const { sdk } = makeFakeSdk({ script: () => [stdoutEvent('ok'), exit(0)] })
            const started = Promise.withResolvers<void>()
            const released = Promise.withResolvers<void>()
            const killed = Promise.withResolvers<void>()
            const sandbox = makeSandbox(
                {
                    ...sdk,
                    create: async (config) => {
                        const vm = await sdk.create(config)

                        return {
                            ...vm,
                            execStream: async (command) => {
                                const handle = await vm.execStream(command)

                                if (command.cmd !== 'slow') {
                                    return handle
                                }

                                started.resolve()
                                await released.promise

                                return {
                                    ...handle,
                                    kill: async () => {
                                        await handle.kill()
                                        killed.resolve()
                                    },
                                }
                            },
                        }
                    },
                },
                fast,
            )
            const vm = yield* sandbox.create(SPEC)
            const opening = Effect.scoped(vm.execStreamWithStdin({ cmd: 'slow' }))
            const fiber = yield* opening.pipe(Effect.timeout('100 millis'), Effect.forkChild)
            yield* Effect.promise(() => started.promise)
            const failure = yield* Effect.flip(Fiber.join(fiber))
            expect(failure._tag).toBe('TimeoutError')

            released.resolve()
            yield* Effect.promise(() => killed.promise)
            expect((yield* vm.exec({ cmd: 'echo' })).stdout).toBe('ok')
        }),
    )

    it.effect('Stream input: bytes then EOF reach the process', () =>
        Effect.gen(function* () {
            const { sandbox, stdin } = setup({ script: () => [stdoutEvent('done'), exit(0)] })
            const vm = yield* sandbox.create(SPEC)
            const proc = yield* vm.execStreamWithStdin({ cmd: 'cat' })

            yield* proc.write('hello ')
            yield* proc.write(new TextEncoder().encode('world'))
            yield* proc.closeStdin

            const events = yield* Stream.runCollect(proc.events)

            expect(stdin).toEqual(['hello ', 'world', '<eof>'])
            expect(events.at(-1)).toEqual({ _tag: 'Exit', code: 0 })
        }),
    )
})
