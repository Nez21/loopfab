import { expect, it } from '@effect/vitest'
import { Agent, AgentError } from '@loopfab/contracts'
import { RuntimeFailure } from '@loopfab/sandbox'
import type { Command, ExecEvent, InteractiveExec, Vm } from '@loopfab/sandbox'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Cause, Deferred, Effect, Exit, Fiber, Stream } from 'effect'
import { TestClock } from 'effect/testing'

import { makeCodexAgent } from '../index.ts'

const options = {
    baseUrl: 'https://gateway.example/v1',
    model: 'fixture-model',
    secretEnv: 'GATEWAY_KEY',
    timeoutMs: 100,
}
const completion: ExecEvent = {
    _tag: 'Stdout',
    data: new TextEncoder().encode(
        '{"type":"turn.completed","usage":{"input_tokens":4,"cached_input_tokens":0,"output_tokens":2,"reasoning_output_tokens":0}}\n',
    ),
}

const setup = Effect.fnUntraced(function* (open: Vm['execStreamWithStdin']) {
    const fake = makeSandboxFake({ scripts: [{ argv: ['echo', 'still here'], reply: { stdout: 'still here' } }] })
    const vm = yield* fake.service.create({ label: 'codex-test', image: 'fixture:latest', allowUnpinned: true })
    const layer = makeCodexAgent({ ...vm, execStreamWithStdin: open }, options)
    const agent = yield* Agent.pipe(Effect.provide(layer))

    return { agent, vm }
})

it.effect('sends exact stdin and EOF while consuming events from one invocation', () =>
    Effect.gen(function* () {
        const reading = yield* Deferred.make<void>()
        const eof = yield* Deferred.make<void>()
        const commands: Command[] = []
        const input: (string | Uint8Array)[] = []
        const prompt = '--not-an-option\n雪\n$(echo not a shell)\n'
        const { agent } = yield* setup((command) =>
            Effect.sync((): InteractiveExec => {
                commands.push(command)

                return {
                    events: Stream.unwrap(
                        Deferred.done(reading, Exit.void).pipe(
                            Effect.andThen(Deferred.await(eof)),
                            Effect.as(Stream.make(completion, { _tag: 'Exit', code: 0 } satisfies ExecEvent)),
                        ),
                    ),
                    write: (data) =>
                        Deferred.await(reading).pipe(
                            Effect.andThen(
                                Effect.sync(() => {
                                    input.push(data)
                                }),
                            ),
                        ),
                    closeStdin: Deferred.done(eof, Exit.void).pipe(Effect.asVoid),
                }
            }),
        )

        yield* agent.run(prompt)
        expect(input).toEqual([prompt])
        expect(commands).toEqual([expect.objectContaining({ cmd: 'codex', cwd: '/work' })])
        expect(commands[0]?.args?.at(-1)).toBe('-')
        expect(commands[0]?.args).not.toContain(prompt)
    }),
)

it.effect.each(['interrupt', 'timeout'] as const)(
    'stops stalled stdin on %s without closing the VM or retrying',
    (mode) =>
        Effect.gen(function* () {
            const writing = yield* Deferred.make<void>()
            let starts = 0
            let stops = 0
            const { agent, vm } = yield* setup(() =>
                Effect.acquireRelease(
                    Effect.sync((): InteractiveExec => {
                        starts += 1

                        return {
                            events: Stream.never,
                            write: () => Deferred.done(writing, Exit.void).pipe(Effect.andThen(Effect.never)),
                            closeStdin: Effect.die('stdin never completed'),
                        }
                    }),
                    () =>
                        Effect.sync(() => {
                            stops += 1
                        }),
                ),
            )
            const turn = yield* agent.run('wait').pipe(Effect.forkChild)
            yield* Deferred.await(writing)

            yield* mode === 'interrupt' ? Fiber.interrupt(turn) : TestClock.adjust(options.timeoutMs)

            const exit = yield* Fiber.await(turn)
            expect.assert(Exit.isFailure(exit))

            if (mode === 'interrupt') {
                expect(Cause.hasInterruptsOnly(exit.cause)).toBe(true)
            } else {
                expect(exit).toEqual(Exit.fail(new AgentError({ reason: 'timeout' })))
            }

            expect([starts, stops]).toEqual([1, 1])
            expect((yield* vm.exec({ cmd: 'echo', args: ['still here'] })).stdout).toBe('still here')
        }),
)

it.effect('sanitizes command failures and times out stalled startup', () =>
    Effect.gen(function* () {
        const startup = yield* Deferred.make<void>()
        const stopped = yield* setup(() =>
            Effect.fail(new RuntimeFailure({ vm: 'private-vm', message: 'private input' })),
        )
        expect(yield* Effect.exit(stopped.agent.run('private prompt'))).toEqual(
            Exit.fail(new AgentError({ reason: 'runtime' })),
        )

        const stalled = yield* setup(() => Deferred.done(startup, Exit.void).pipe(Effect.andThen(Effect.never)))
        const turn = yield* stalled.agent.run('wait').pipe(Effect.forkChild)
        yield* Deferred.await(startup)
        yield* TestClock.adjust(options.timeoutMs)
        expect(yield* Fiber.await(turn)).toEqual(Exit.fail(new AgentError({ reason: 'timeout' })))
    }),
)

it.effect.each([
    ['a plain HTTP gateway', { baseUrl: 'http://gateway.example/v1' }],
    ['gateway credentials in the URL', { baseUrl: 'https://user:pass@gateway.example/v1' }],
    ['a non-positive deadline', { timeoutMs: 0 }],
] as const)('reports %s as a configuration error without starting Codex', ([, override]) =>
    Effect.gen(function* () {
        let starts = 0
        const fake = makeSandboxFake()
        const vm = yield* fake.service.create({ label: 'codex-test', image: 'fixture:latest', allowUnpinned: true })
        const open: Vm['execStreamWithStdin'] = () =>
            Effect.sync(() => {
                starts += 1
            }).pipe(Effect.andThen(Effect.never))
        const agent = yield* Agent.pipe(
            Effect.provide(makeCodexAgent({ ...vm, execStreamWithStdin: open }, { ...options, ...override })),
        )
        expect(yield* Effect.exit(agent.run('prompt'))).toEqual(Exit.fail(new AgentError({ reason: 'configuration' })))
        expect(starts).toBe(0)
    }),
)

it.effect('resumes the recorded thread on later turns of the same binding', () =>
    Effect.gen(function* () {
        const thread = '01a2475a-ee62-73c1-ae77-9f3c99bea006'
        const started: ExecEvent = {
            _tag: 'Stdout',
            data: new TextEncoder().encode(`${JSON.stringify({ type: 'thread.started', thread_id: thread })}\n`),
        }
        const commands: Command[] = []
        const open: Vm['execStreamWithStdin'] = (command) =>
            Effect.sync((): InteractiveExec => {
                commands.push(command)

                return {
                    events: Stream.make(started, completion, { _tag: 'Exit', code: 0 } satisfies ExecEvent),
                    write: () => Effect.void,
                    closeStdin: Effect.void,
                }
            })
        const fake = makeSandboxFake()
        const vm = yield* fake.service.create({ label: 'codex-test', image: 'fixture:latest', allowUnpinned: true })
        const layer = makeCodexAgent({ ...vm, execStreamWithStdin: open }, options)
        const first = yield* Agent.pipe(Effect.provide(layer))
        yield* first.run('build')
        yield* first.run('repair')

        const fresh = yield* Agent.pipe(Effect.provide(layer))
        yield* fresh.run('other')

        const args = commands.map((command) => command.args ?? [])
        expect(args[0]?.slice(0, 2)).toEqual(['exec', '--json'])
        expect(args[0]).not.toContain('--ephemeral')
        expect(args[1]?.slice(0, 3)).toEqual(['exec', 'resume', '--json'])
        expect(args[1]?.slice(-2)).toEqual([thread, '-'])
        expect(args[2]?.slice(0, 2)).toEqual(['exec', '--json'])
    }),
)

it.effect('passes the instructions on first and resumed turns without letting them set options', () =>
    Effect.gen(function* () {
        const started: ExecEvent = {
            _tag: 'Stdout',
            data: new TextEncoder().encode(
                `${JSON.stringify({ type: 'thread.started', thread_id: '01a2475a-ee62-73c1-ae77-9f3c99bea006' })}\n`,
            ),
        }
        const instructions = 'Say "hi" \\ twice.\nmodel="other"\n\u{7F}雪'
        const commands: Command[] = []
        const input: (string | Uint8Array)[] = []
        const fake = makeSandboxFake()
        const vm = yield* fake.service.create({ label: 'codex-test', image: 'fixture:latest', allowUnpinned: true })
        const open: Vm['execStreamWithStdin'] = (command) =>
            Effect.sync((): InteractiveExec => {
                commands.push(command)

                return {
                    events: Stream.make(started, completion, { _tag: 'Exit', code: 0 } satisfies ExecEvent),
                    write: (data) => Effect.sync(() => void input.push(data)),
                    closeStdin: Effect.void,
                }
            })
        const bind = (extra: { readonly instructions?: string }) =>
            Agent.pipe(Effect.provide(makeCodexAgent({ ...vm, execStreamWithStdin: open }, { ...options, ...extra })))
        const agent = yield* bind({ instructions })
        yield* agent.run('build')
        yield* agent.run('repair')
        yield* (yield* bind({})).run('plain')

        const flags = commands.map((command) =>
            (command.args ?? []).filter((argument) => argument.startsWith('developer_instructions=')),
        )
        expect(flags.map((found) => found.length)).toEqual([1, 1, 0])
        const value = flags[1]?.[0]?.slice('developer_instructions='.length) ?? ''
        expect(value).not.toMatch(/[\n\u{7F}]/u)
        expect(JSON.parse(value)).toBe(instructions)
        expect(commands[0]?.args?.filter((argument) => argument.startsWith('model='))).toEqual([
            `model=${JSON.stringify(options.model)}`,
        ])
        expect(input).toEqual(['build', 'repair', 'plain'])
    }),
)
