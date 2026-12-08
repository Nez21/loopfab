import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { PassThrough, Writable } from 'node:stream'

import { expect, it } from '@effect/vitest'
import { makeCodexAgent } from '@loopfab/agent-codex'
import { Agent, reportEvent, reportOperation, withEventSource } from '@loopfab/contracts'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { ConfigProvider, Deferred, Effect, Exit, Fiber, Stream, Terminal } from 'effect'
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
        expect(yield* Effect.flip(run)).toMatchObject({ _tag: 'RunEnded', code: 1 })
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
                        stage: '[redacted]',
                        step: '[redacted]',
                        vm: '[redacted]',
                        turn: '[redacted]',
                        data: { itemId: '[redacted]', command: 'echo [redacted]' },
                    },
                    {
                        type: 'run.state.saved',
                        data: { ref: 'refs/[redacted]', revision: '[redacted]', status: 'paused' },
                    },
                    { type: 'published', data: { branch: 'loopfab/[redacted]', commit: '[redacted]' } },
                    { type: 'command.ended', stage: '[redacted]' },
                ])
            } else {
                expect(lines).toEqual([
                    '[[redacted] / [redacted] / [redacted] / [redacted] / [redacted]] agent.command.started echo [redacted]\n',
                    '[] run.state.saved refs/[redacted] [redacted] paused\n',
                    '[] published loopfab/[redacted] [redacted]\n',
                    '[[redacted]] command.ended paused (exit 0)\n',
                ])
            }
        }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENAI_API_KEY: 'command' })))),
)

it.effect('bounds an interrupted operation’s writes and warns only once', () =>
    Effect.gen(function* () {
        const started = yield* Deferred.make<void>()
        const stalled = yield* Deferred.make<void>()
        let writes = 0
        let diagnostics = ''
        const stdout = new Writable({
            write(_chunk, _encoding, callback) {
                if (++writes <= 2) {
                    callback()
                } else {
                    Effect.runSync(Deferred.done(stalled, Exit.void))
                }
            },
        })
        const stderr = new Writable({
            write(chunk: Buffer, _encoding, callback) {
                diagnostics += chunk.toString()
                callback()
            },
        })
        const turn = reportOperation(
            Deferred.done(started, Exit.void).pipe(Effect.andThen(Effect.never)),
            { type: 'turn.started', data: {} },
            (data) => ({ type: 'turn.ended', data }),
            () => ({ outcome: 'succeeded' }),
        )
        const command = yield* runWithOutput(true, 'build', streamOutput(stdout, stderr), () =>
            reportOperation(
                turn,
                { type: 'stage.started', data: {} },
                (data) => ({ type: 'stage.ended', data }),
                () => ({ outcome: 'succeeded' }),
            ),
        ).pipe(Effect.forkChild)
        yield* Deferred.await(started)
        const shutdown = yield* Fiber.interrupt(command).pipe(Effect.forkChild)
        yield* Deferred.await(stalled)
        yield* TestClock.adjust(5000)
        yield* Fiber.join(shutdown)
        expect(writes).toBe(3)
        expect(stdout.destroyed).toBe(true)
        expect(diagnostics.split('\n').filter(Boolean)).toEqual([
            'warning: output delivery timed out; dropped 2 events',
        ])
    }).pipe(Effect.provide(configured)),
)

it.effect('closes only stalled stderr and delivers a counted warning to JSON stdout', () =>
    Effect.gen(function* () {
        const pending = yield* Deferred.make<void>()
        const events: unknown[] = []
        const stdout = new Writable({
            write(chunk: Buffer, _encoding, callback) {
                events.push(JSON.parse(chunk.toString()))
                callback()
            },
        })
        const stderr = new Writable({
            write() {
                Effect.runSync(Deferred.done(pending, Exit.void))
            },
        })
        const command = yield* runWithOutput(true, 'build', streamOutput(stdout, stderr), () =>
            reportOperation(
                output.error('diagnostic').pipe(Effect.as({ outcome: 'succeeded', exitCode: 0 })),
                { type: 'stage.started', data: {} },
                (data) => ({ type: 'stage.ended', data }),
                (result) => ({ outcome: result.outcome }),
            ),
        ).pipe(Effect.forkChild)
        yield* Deferred.await(pending)
        const shutdown = yield* Fiber.interrupt(command).pipe(Effect.forkChild)
        yield* TestClock.adjust(5000)
        yield* Fiber.join(shutdown)

        expect(stderr.destroyed).toBe(true)
        expect(stdout.destroyed).toBe(false)
        expect(events).toEqual([
            expect.objectContaining({ type: 'stage.started', sequence: 1 }),
            expect.objectContaining({ type: 'stage.ended', data: { outcome: 'interrupted' } }),
            expect.objectContaining({ type: 'output.warning', data: { droppedEvents: 1 } }),
        ])
    }).pipe(Effect.provide(configured)),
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
        const token = /^::stop-commands::(.+)$/.exec(lines[0] ?? '')?.[1]
        expect(token).toMatch(/^[0-9a-f-]{36}$/)
        expect(lines.at(-1)).toBe(`::${token}::`)
        expect(lines.slice(1, -1).filter((line) => line.startsWith('::'))).toEqual([])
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

it.for([0, 4])(
    'exits with status %s after cleanup when an open stdout pipe stays full',
    { timeout: 10_000 },
    async (exitCode, context) => {
        const child = spawn(
            process.execPath,
            [
                '--input-type=module',
                '-e',
                `
            import { NodeRuntime } from '@effect/platform-node'
            import { Effect } from 'effect'
            import { processOutput, runWithOutput } from './src/output.ts'

            const { write, teardown } = processOutput()
            runWithOutput(true, 'review', write, () => Effect.succeed({
                outcome: 'preview',
                exitCode: ${exitCode},
                preview: { base: 'a', head: 'b', rules: ['x'.repeat(2 ** 22)], files: [], groups: [] },
            })).pipe(
                Effect.ensuring(Effect.sync(() => process.stderr.write('cleaned up\\n'))),
                NodeRuntime.runMain({ teardown }),
            )
            `,
            ],
            { timeout: 9000 },
        )
        context.onTestFinished(() => {
            child.kill()
        })
        let diagnostics = ''
        child.stderr.setEncoding('utf8').on('data', (text: string) => {
            diagnostics += text
        })
        const [code] = await once(child, 'exit')
        expect(code).toBe(exitCode)
        expect(diagnostics).toContain('warning: output delivery timed out; dropped 1 event\ncleaned up\n')
    },
)

it.effect('keeps backpressure during an active run and starts the deadline at cancellation', () =>
    Effect.gen(function* () {
        const pending = yield* Deferred.make<void>()
        const diagnostics: string[] = []
        const command = yield* runWithOutput(
            true,
            'build',
            (channel, text) =>
                channel === 'stdout'
                    ? Deferred.done(pending, Exit.void).pipe(Effect.andThen(Effect.never))
                    : Effect.sync(() => void diagnostics.push(text)),
            () =>
                reportEvent({ type: 'stage.ended', data: { outcome: 'succeeded' } }).pipe(Effect.andThen(Effect.never)),
        ).pipe(Effect.forkChild)

        yield* Deferred.await(pending)
        yield* TestClock.adjust(6000)
        expect(diagnostics).toEqual([])
        const shutdown = yield* Fiber.interrupt(command).pipe(Effect.forkChild)
        yield* TestClock.adjust(5000)
        yield* Fiber.join(shutdown)
        expect(diagnostics).toEqual(['warning: output delivery timed out; dropped 1 event\n'])
    }).pipe(Effect.provide(configured)),
)

it('cancels a silent invocation when the reader disconnects from its stdout socket', async (context) => {
    const child = spawn(
        process.execPath,
        [
            '--input-type=module',
            '-e',
            `
            import { NodeRuntime } from '@effect/platform-node'
            import { Effect } from 'effect'
            import { processOutput, runWithOutput } from './src/output.ts'

            const { write, teardown } = processOutput()
            runWithOutput(true, 'spec', write, () => Effect.never.pipe(
                Effect.onInterrupt(() => Effect.sync(() => process.stderr.write('cleaned up\\n'))),
            )).pipe(NodeRuntime.runMain({ teardown }))
            process.stderr.write('ready\\n')
            `,
        ],
        { timeout: 3000 },
    )
    context.onTestFinished(() => {
        child.kill()
    })
    const exited = once(child, 'exit')
    let diagnostics = ''
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
        diagnostics += text

        if (diagnostics.includes('ready\n')) {
            child.stdout.destroy()
        }
    })
    const [code] = await exited
    expect(code).toBe(1)
    expect(diagnostics).toContain('cleaned up\n')
})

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

it.effect('shares one shutdown deadline across summaries and the final event', () =>
    Effect.gen(function* () {
        const summary = yield* Deferred.make<void>()
        const command = yield* runWithOutput(
            true,
            'build',
            (channel, text) => {
                if (channel === 'stdout') {
                    return Effect.never
                }

                return text.startsWith('summary')
                    ? Effect.sleep(4000).pipe(Effect.andThen(Deferred.done(summary, Exit.void)), Effect.asVoid)
                    : Effect.void
            },
            (_, beginShutdown) =>
                Effect.sleep(10_000).pipe(
                    Effect.andThen(beginShutdown),
                    Effect.andThen(output.log('summary')),
                    Effect.as({ outcome: 'succeeded', exitCode: 0 }),
                ),
        ).pipe(Effect.forkChild)
        yield* TestClock.adjust(14_000)
        expect(yield* Deferred.isDone(summary)).toBe(true)
        expect(command.pollUnsafe()).toBeUndefined()
        yield* TestClock.adjust(1000)
        expect(command.pollUnsafe()).toEqual(Exit.void)
    }).pipe(Effect.provide(configured)),
)

it.effect('keeps JSON stdout writable after a shutdown summary stalls stderr', () =>
    Effect.gen(function* () {
        const stdout: unknown[] = []
        const pending = yield* Deferred.make<void>()
        const writer = streamOutput(
            new Writable({
                write(chunk: Buffer, _encoding, callback) {
                    stdout.push(JSON.parse(chunk.toString()))
                    callback()
                },
            }),
            new Writable({
                write() {
                    Effect.runSync(Deferred.done(pending, Exit.void))
                },
            }),
        )
        const command = yield* runWithOutput(true, 'review', writer, (_, beginShutdown) =>
            beginShutdown.pipe(Effect.andThen(output.log('summary')), Effect.as({ outcome: 'preview', exitCode: 0 })),
        ).pipe(Effect.forkChild)

        yield* Deferred.await(pending)
        yield* TestClock.adjust(5000)
        yield* Fiber.join(command)
        expect(stdout).toMatchObject([
            { type: 'command.ended', data: { exitCode: 0 } },
            { type: 'output.warning', data: { droppedEvents: 1 } },
        ])
    }).pipe(Effect.provide(configured)),
)
