import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { PassThrough } from 'node:stream'

import { expect, it } from '@effect/vitest'
import { makeCodexAgent } from '@loopfab/agent-codex'
import { Agent, reportEvent, withEventSource } from '@loopfab/contracts'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Cause, ConfigProvider, Deferred, Effect, Exit, Fiber, Stream, Terminal } from 'effect'
import { TestClock } from 'effect/testing'

import { output, runWithOutput, streamOutput } from '../output.ts'
import { planningLines, questionLines } from '../summary.ts'

const secret = 's[ec]ret.$&'
const configured = ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENAI_API_KEY: secret }))

it.effect.each([false, true])('labels events and protects managed secrets (json: %s)', (json) => {
    const bytes = { stdout: '', stderr: '' }

    return Effect.gen(function* () {
        yield* runWithOutput(
            json,
            'build',
            (channel, text) =>
                Effect.sync(() => {
                    bytes[channel] += text
                }),
            () =>
                Effect.gen(function* () {
                    yield* Effect.forEach(
                        ['vm-1', 'vm-2'],
                        (vm) =>
                            withEventSource(
                                reportEvent({
                                    type: 'agent.message',
                                    data: { itemId: 'same-item', text: `first ${secret}\nsecond\u{1B}[2J` },
                                }),
                                { workItem: 'widget', stage: 'build', step: 'compile', vm, turn: 'turn-1' },
                            ),
                        { concurrency: 'unbounded' },
                    )
                    yield* output.log(`summary ${secret}`)
                    yield* output.error(`diagnostic ${secret}`)

                    return { workItem: 'widget', outcome: 'published', exitCode: 0 }
                }),
        )

        expect(bytes.stdout + bytes.stderr).not.toContain(secret)

        if (json) {
            const events = bytes.stdout
                .trimEnd()
                .split('\n')
                .map((line) => JSON.parse(line))
            expect(events.map(({ sequence }) => sequence)).toEqual([1, 2, 3])
            expect(events.slice(0, 2)).toEqual(
                expect.arrayContaining(
                    ['vm-1', 'vm-2'].map((vm) =>
                        expect.objectContaining({
                            version: 1,
                            timestamp: expect.stringMatching(/Z$/),
                            type: 'agent.message',
                            workItem: 'widget',
                            stage: 'build',
                            step: 'compile',
                            vm,
                            turn: 'turn-1',
                            data: { itemId: 'same-item', text: 'first [redacted]\nsecond\u{1B}[2J' },
                        }),
                    ),
                ),
            )
            expect(events[2]).toMatchObject({ type: 'command.ended', data: { outcome: 'published', exitCode: 0 } })
            expect(bytes.stderr).toBe('summary [redacted]\ndiagnostic [redacted]\n')
        } else {
            expect(bytes.stdout).toContain(
                '[widget / build / compile / vm-1 / turn-1] agent.message first [redacted]\n',
            )
            expect(bytes.stdout).toContain(
                '[widget / build / compile / vm-2 / turn-1] agent.message second\\u{1b}[2J\n',
            )
            expect(bytes.stdout).toContain('summary [redacted]\n')
            expect(bytes.stdout.match(/command\.ended published \(exit 0\)/g)).toHaveLength(1)
            expect(bytes.stderr).toBe('diagnostic [redacted]\n')
        }
    }).pipe(Effect.provide(configured))
})

it.effect('stops reporting on a closed stream and unwinds the running operation', () =>
    Effect.gen(function* () {
        const stdout = new PassThrough()
        const stderr = new PassThrough()
        stdout.resume()
        stderr.resume()
        let isReleased = false
        const run = runWithOutput(true, 'build', streamOutput(stdout, stderr), () =>
            Effect.gen(function* () {
                yield* reportEvent({ type: 'stage.started', data: {} })
                stdout.destroy()

                return yield* Effect.never
            }).pipe(
                Effect.ensuring(
                    Effect.sync(() => {
                        isReleased = true
                    }),
                ),
            ),
        )
        const exit = yield* Effect.exit(run)
        expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
        expect(isReleased).toBe(true)
    }).pipe(Effect.provide(configured)),
)

it.effect.each([false, true])('redacts a secret split across Codex chunks (json: %s)', (json) =>
    Effect.gen(function* () {
        const fake = makeSandboxFake()
        const vm = yield* fake.service.create({ label: 'codex', image: 'fixture:latest', allowUnpinned: true })
        const message =
            JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', id: '1', text: secret } }) + '\n'
        const split = message.indexOf(secret) + 3
        const completion =
            JSON.stringify({
                type: 'turn.completed',
                usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 },
            }) + '\n'
        const encoder = new TextEncoder()
        const layer = makeCodexAgent(
            {
                ...vm,
                execStreamWithStdin: () =>
                    Effect.succeed({
                        events: Stream.make(
                            { _tag: 'Stdout', data: encoder.encode(message.slice(0, split)) },
                            { _tag: 'Stdout', data: encoder.encode(message.slice(split) + completion) },
                            { _tag: 'Exit', code: 0 },
                        ),
                        closeStdin: Effect.void,
                        write: () => Effect.void,
                    }),
            },
            { baseUrl: 'https://api.example.test', model: 'fixture', secretEnv: 'GATEWAY_KEY' },
        )
        let stdout = ''
        yield* runWithOutput(
            json,
            'build',
            (_, text) =>
                Effect.sync(() => {
                    stdout += text
                }),
            () =>
                Effect.gen(function* () {
                    const agent = yield* Agent
                    yield* agent.run('fixture', reportEvent).pipe(Effect.orDie)

                    return { outcome: 'published', exitCode: 0 }
                }).pipe(Effect.provide(layer)),
        )
        expect(stdout).not.toContain(secret)
        expect(stdout).toContain('[redacted]')
    }).pipe(Effect.provide(configured)),
)

it.effect.each([false, true])(
    'protects source and data values while preserving event names and keys (json: %s)',
    (json) =>
        Effect.gen(function* () {
            const lines: string[] = []
            yield* runWithOutput(
                json,
                'command',
                (_, text) => Effect.sync(() => void lines.push(text)),
                () =>
                    Effect.gen(function* () {
                        yield* withEventSource(
                            reportEvent({
                                type: 'agent.command.started',
                                data: { itemId: 'command', command: 'echo command' },
                            }),
                            { workItem: 'command', stage: 'command', step: 'command', vm: 'command', turn: 'command' },
                        )
                        yield* reportEvent({
                            type: 'run.state.saved',
                            data: { ref: 'refs/command', revision: 'command', status: 'paused' },
                        })

                        yield* reportEvent({
                            type: 'published',
                            data: { branch: 'loopfab/command', commit: 'command' },
                        })

                        return { outcome: 'paused', exitCode: 0 }
                    }),
            )

            if (json) {
                expect(lines.map((line) => JSON.parse(line))).toMatchObject([
                    {
                        type: 'agent.command.started',
                        workItem: '[redacted]',
                        stage: 'command',
                        step: '[redacted]',
                        vm: 'command',
                        turn: 'command',
                        data: { itemId: '[redacted]', command: 'echo [redacted]' },
                    },
                    {
                        type: 'run.state.saved',
                        data: { ref: 'refs/[redacted]', revision: '[redacted]', status: 'paused' },
                    },
                    { type: 'published', data: { branch: 'loopfab/[redacted]', commit: '[redacted]' } },
                    { type: 'command.ended', stage: 'command' },
                ])
            } else {
                expect(lines).toEqual([
                    '[[redacted] / command / [redacted] / command / command] agent.command.started echo [redacted]\n',
                    '[] run.state.saved refs/[redacted] [redacted] paused\n',
                    '[] published loopfab/[redacted] [redacted]\n',
                    '[command] command.ended paused (exit 0)\n',
                ])
            }
        }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENAI_API_KEY: 'command' })))),
)

it.effect('labels every guest line, stops GitHub workflow commands and prints terminal quit', () =>
    Effect.gen(function* () {
        let stdout = ''
        const result = yield* runWithOutput(
            false,
            'spec',
            (_, text) =>
                Effect.sync(() => {
                    stdout += text
                }),
            () =>
                Effect.gen(function* () {
                    yield* Effect.forEach(
                        [
                            ...planningLines({ phase: 'alignment', brief: 'brief\n::error::fake' }, 'spec'),
                            ...questionLines(
                                [{ question: 'question\nfinished', options: ['a\n::warning::fake'] }],
                                'spec',
                            ),
                        ],
                        output.log,
                        { discard: true },
                    )
                    yield* withEventSource(
                        reportEvent({ type: 'agent.message', data: { itemId: '1', text: 'hello\n::error::fake' } }),
                        { stage: 'spec' },
                    )

                    return yield* new Terminal.QuitError()
                }),
        ).pipe(Effect.flip)
        expect(result).toMatchObject({ code: 130 })
        const lines = stdout.trimEnd().split('\n')
        expect(lines.filter((line) => line.startsWith('::'))).toEqual([])
        expect(lines).toEqual(
            expect.arrayContaining([
                '[spec] ::error::fake',
                '[spec] finished',
                '[spec] ::warning::fake',
                '[spec] agent.message ::error::fake',
                '[spec] command.ended interrupted (exit 130)',
            ]),
        )
    }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ GITHUB_ACTIONS: 'true' })))),
)

it('interrupts the command and runs cleanup when a stdout reader closes its pipe', async (context) => {
    const child = spawn(
        process.execPath,
        [
            '--input-type=module',
            '-e',
            `
            import { NodeRuntime } from '@effect/platform-node'
            import { Effect } from 'effect'
            import { reportEvent } from '@loopfab/contracts'
            import { output, processOutput, runWithOutput } from './src/output.ts'

            runWithOutput(true, 'spec', processOutput(), () =>
                output.error('ready').pipe(
                    Effect.andThen(reportEvent({ type: 'agent.message', data: { itemId: '1', text: 'x'.repeat(2 ** 22) } })),
                    Effect.andThen(Effect.never),
                    Effect.onInterrupt(() => output.error('cleaned up')),
                ),
            ).pipe(NodeRuntime.runMain())
            `,
        ],
        { timeout: 5000 },
    )
    context.onTestFinished(() => {
        child.kill()
    })
    const closed = once(child, 'close')
    let diagnostics = ''
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
        diagnostics += text

        if (diagnostics.includes('ready\n')) {
            child.stdout.destroy()
        }
    })
    const [code] = await closed
    expect(code).toBe(130)
    expect(diagnostics).toContain('cleaned up\n')
}, 8000)

it.effect('preserves an ISO timestamp even when its year is a managed secret', () =>
    Effect.gen(function* () {
        yield* TestClock.setTime(Date.UTC(2026, 0, 1))
        const lines: string[] = []
        yield* runWithOutput(
            true,
            'build',
            (_, text) => Effect.sync(() => void lines.push(text)),
            () => Effect.succeed({ workItem: 'item-2026', outcome: 'succeeded', exitCode: 0 }),
        )
        expect(JSON.parse(lines[0]!)).toMatchObject({
            version: 1,
            type: 'command.ended',
            timestamp: '2026-01-01T00:00:00.000Z',
            sequence: 1,
            workItem: 'item-[redacted]',
        })
    }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENAI_API_KEY: '2026' })))),
)

it.effect.each([false, true])('protects workflow command text and preserves generated outcomes (json: %s)', (json) =>
    Effect.gen(function* () {
        const bytes = { stdout: '', stderr: '' }
        yield* runWithOutput(
            json,
            'build',
            (channel, text) =>
                Effect.sync(() => {
                    bytes[channel] += text
                }),
            () =>
                Effect.gen(function* () {
                    yield* output.log('summary\n::warning::published')
                    yield* output.error('diagnostic\n  ::error::published')
                    yield* Effect.logWarning('log published')
                    yield* reportEvent({ type: 'agent.message', data: { itemId: '1', text: '::notice::published' } })

                    return { outcome: 'published', exitCode: 0 }
                }),
        )
        expect(bytes.stderr).toContain('diagnostic\n|   ::error::[redacted]')
        expect(bytes.stderr).toContain('log [redacted]')

        if (json) {
            const events = bytes.stdout
                .trim()
                .split('\n')
                .map((line) => JSON.parse(line))
            expect(events[0]).toMatchObject({ data: { text: '::notice::[redacted]' } })
            expect(events[1]).toMatchObject({ data: { outcome: 'published', exitCode: 0 } })
            expect(bytes.stderr).toContain('summary\n| ::warning::[redacted]')
        } else {
            expect(bytes.stdout).toContain('summary\n| ::warning::[redacted]')
            expect(bytes.stdout).toContain('command.ended published (exit 0)')
        }
    }).pipe(
        Effect.provide(
            ConfigProvider.layer(
                ConfigProvider.fromUnknown({
                    GITHUB_ACTIONS: 'true',
                    OPENAI_API_KEY: 'published',
                }),
            ),
        ),
    ),
)

it.effect.each([false, true])(
    'waits for stream backpressure without a delivery deadline (stderr: %s)',
    (isDiagnostic) =>
        Effect.gen(function* () {
            const pending = yield* Deferred.make<void>()
            const release = yield* Deferred.make<void>()
            const lines: string[] = []
            const command = yield* runWithOutput(
                true,
                'build',
                (channel, text) =>
                    Effect.gen(function* () {
                        if (channel === (isDiagnostic ? 'stderr' : 'stdout') && lines.length === 0) {
                            yield* Deferred.done(pending, Exit.void)
                            yield* Deferred.await(release)
                        }

                        lines.push(text)
                    }),
                () =>
                    (isDiagnostic ? output.error('summary') : reportEvent({ type: 'stage.started', data: {} })).pipe(
                        Effect.as({ outcome: 'published', exitCode: 0 }),
                    ),
            ).pipe(Effect.forkChild)
            yield* Deferred.await(pending)
            yield* TestClock.adjust(10_000)
            expect(command.pollUnsafe()).toBeUndefined()
            expect(lines).toEqual([])
            yield* Deferred.done(release, Exit.void)
            yield* Fiber.join(command)
            expect(lines).toHaveLength(2)
            expect(JSON.parse(lines[1]!)).toMatchObject({ type: 'command.ended', data: { outcome: 'published' } })
        }).pipe(Effect.provide(configured)),
)
