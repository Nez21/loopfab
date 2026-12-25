import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { PassThrough } from 'node:stream'
import { WriteStream } from 'node:tty'

import { expect, it } from '@effect/vitest'
import { makeCodexAgent } from '@loopfab/agent-codex'
import { Agent, reportEvent, withEventSource } from '@loopfab/contracts'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Cause, ConfigProvider, Deferred, Effect, Exit, Fiber, Stream, Terminal } from 'effect'
import { TestClock } from 'effect/testing'
import { vi } from 'vitest'

import { output, runWithOutput, streamOutput } from '../output.ts'
import { planningLines, questionLines } from '../summary.ts'

const secret = 's[ec]ret.$&'
const configured = ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENAI_API_KEY: secret }))

it.effect('uses one heading and numbers turns independently within each stage and step', () =>
    Effect.gen(function* () {
        const lines: string[] = []
        yield* runWithOutput(
            false,
            'build',
            (_, text) => Effect.sync(() => void lines.push(text)),
            () =>
                Effect.gen(function* () {
                    yield* withEventSource(reportEvent({ type: 'question.asked', data: { questions: [] } }), {
                        workItem: 'hidden',
                        stage: 'build',
                        turn: 'hidden',
                    })
                    yield* Effect.forEach(
                        [
                            { workItem: 'widget', stage: 'build', step: 'build' },
                            { stage: 'build', turn: 'a', vm: 'vm-a' },
                            { stage: 'build', step: 'build', turn: 'b' },
                            { stage: 'build', step: 'build', turn: 'a' },
                            { stage: 'build', step: 'repair', turn: 'c' },
                            { stage: 'verify', step: 'repair', turn: 'd' },
                            { step: 'repair', group: 'group-1', reviewer: 'r1' },
                            {
                                stage: 'review',
                                step: 'review',
                                turn: 'e',
                                turnLabel: 'review-g1-r1',
                                group: 'g1',
                                reviewer: 'r1',
                            },
                            { stage: 'review', turn: 'f', turnLabel: 'review-g2-r1', group: 'g2', reviewer: 'r1' },
                            { stage: 'review', turn: 'g' },
                        ],
                        (source) => withEventSource(reportEvent({ type: 'stage.started', data: {} }), source),
                    )
                    yield* reportEvent({ type: 'stage.started', data: {} })

                    return { workItem: 'widget', outcome: 'published', exitCode: 0 }
                }),
        )
        expect(lines.join('')).toBe(
            [
                'widget: [build] stage.started',
                '[build t1] stage.started',
                '[build t2] stage.started',
                '[build t1] stage.started',
                '[build/repair t1] stage.started',
                '[verify/repair t1] stage.started',
                '[repair group-1 r1] stage.started',
                '[review review-g1-r1] stage.started',
                '[review review-g2-r1] stage.started',
                '[review t3] stage.started',
                'stage.started',
                '[build] command.ended published (exit 0)',
                '',
            ].join('\n'),
        )
    }).pipe(Effect.provide(configured)),
)

it.effect.each([false, true])('renders shell transcripts and limits only human command output (json: %s)', (json) =>
    Effect.gen(function* () {
        const captured = `${secret}\u{1B}[2J\n\n  ::error::fake\n##[warning]fake\nfive\nsix\nseven\n`
        const lines: string[] = []
        yield* runWithOutput(
            json,
            'build',
            (_, text) => Effect.sync(() => void lines.push(text)),
            () =>
                withEventSource(
                    Effect.gen(function* () {
                        yield* reportEvent({ type: 'agent.message', data: { itemId: '1', text: 'first\nsecond' } })
                        yield* reportEvent({
                            type: 'agent.command.started',
                            data: { itemId: '2', command: '/bin/sh\t-lc\t"echo\tready"' },
                        })
                        yield* reportEvent({
                            type: 'agent.command.ended',
                            data: {
                                itemId: '2',
                                command: "/bin/bash -lc 'echo ready\n\necho done\n'",
                                exitCode: 1,
                                output: captured,
                            },
                        })
                        yield* reportEvent({
                            type: 'agent.command.ended',
                            data: { itemId: '3', command: "/bin/sh -lc 'echo extra' other\n", output: 'tail\n' },
                        })
                        yield* reportEvent({ type: 'agent.message', data: { itemId: '4', text: 'hello' } }).pipe(
                            Effect.andThen(
                                reportEvent({
                                    type: 'agent.command.ended',
                                    data: { itemId: '5', command: 'true', exitCode: 0, output: '' },
                                }),
                            ),
                        )

                        return { outcome: 'published', exitCode: 0 }
                    }),
                    { workItem: '界界e\u{301}', stage: 'build', turn: 'a' },
                ),
        )

        if (json) {
            expect(JSON.parse(lines[2]!)).toMatchObject({
                data: {
                    command: "/bin/bash -lc 'echo ready\n\necho done\n'",
                    output: captured.replace(secret, '[redacted]'),
                    exitCode: 1,
                },
            })
        } else {
            expect(lines.join('')).toBe(
                [
                    '界界e\u{301}: [build t1] > first',
                    '                  second',
                    String.raw`[build t1] $ echo\u{9}ready`,
                    '[build t1] $ echo ready',
                    ' '.repeat(11),
                    '           echo done (exit 1)',
                    String.raw`           [redacted]\u{1b}[2J`,
                    ' '.repeat(11),
                    '|              ::error::fake',
                    '|            ##[warning]fake',
                    '           five',
                    '           … 2 more lines',
                    "[build t1] $ /bin/sh -lc 'echo extra' other",
                    '           tail',
                    '[build t1] > hello',
                    '[build t1] $ true (exit 0)',
                    '[build] command.ended published (exit 0)',
                    '',
                ].join('\n'),
            )
        }
    }).pipe(
        Effect.provide(
            ConfigProvider.layer(
                ConfigProvider.fromUnknown({
                    OPENAI_API_KEY: secret,
                    GITHUB_ACTIONS: 'true',
                }),
            ),
        ),
    ),
)

it.effect.each([false, true])('shows file edits with redacted paths (json: %s)', (json) =>
    Effect.gen(function* () {
        const lines: string[] = []
        yield* runWithOutput(
            json,
            'build',
            (_, text) => Effect.sync(() => void lines.push(text)),
            () =>
                withEventSource(
                    Effect.gen(function* () {
                        yield* reportEvent({
                            type: 'agent.files.changed',
                            data: {
                                itemId: '1',
                                changes: [
                                    { path: '/work/a.js', kind: 'add' },
                                    { path: `/work/${secret}.js`, kind: 'update' },
                                ],
                                outcome: 'applied',
                            },
                        })
                        yield* reportEvent({
                            type: 'agent.files.changed',
                            data: { itemId: '2', changes: [{ path: 'b\nc', kind: 'delete' }], outcome: 'failed' },
                        })

                        return { outcome: 'published', exitCode: 0 }
                    }),
                    { workItem: 'fix', stage: 'build', turn: 'a' },
                ),
        )

        if (json) {
            expect(JSON.parse(lines[0]!)).toMatchObject({
                type: 'agent.files.changed',
                data: {
                    changes: [
                        { path: '/work/a.js', kind: 'add' },
                        { path: '/work/[redacted].js', kind: 'update' },
                    ],
                    outcome: 'applied',
                },
            })
        } else {
            expect(lines.join('')).toBe(
                [
                    'fix: [build t1] ~ add /work/a.js',
                    '                ~ update /work/[redacted].js',
                    '[build t1] ~ delete b c (failed)',
                    '[build] command.ended published (exit 0)',
                    '',
                ].join('\n'),
            )
        }
    }).pipe(Effect.provide(configured)),
)

it.for([
    { tty: true, force: undefined, noColor: undefined, color: true },
    { tty: false, force: undefined, noColor: undefined, color: false },
    { tty: true, force: undefined, noColor: '1', color: false },
    { tty: false, force: '1', noColor: '1', color: true },
])('follows destination color policy (%j)', async ({ tty, force, noColor, color }, context) => {
    vi.stubEnv('FORCE_COLOR', force)
    vi.stubEnv('NO_COLOR', noColor)
    context.onTestFinished(() => {
        vi.unstubAllEnvs()
    })
    const stdout = new PassThrough()

    if (tty) {
        Object.assign(stdout, {
            isTTY: true,
            getColorDepth: () =>
                WriteStream.prototype.getColorDepth({ TERM: 'xterm-256color', ...(noColor && { NO_COLOR: noColor }) }),
        })
    }

    let actual = ''
    stdout.setEncoding('utf8').on('data', (text: string) => {
        actual += text
    })
    await expect(
        Effect.runPromise(
            runWithOutput(false, 'build', streamOutput(stdout, new PassThrough()), () =>
                withEventSource(
                    Effect.gen(function* () {
                        yield* reportEvent({ type: 'stage.started', data: {} })
                        yield* withEventSource(
                            Effect.gen(function* () {
                                yield* reportEvent({
                                    type: 'agent.message',
                                    data: { itemId: '1', text: 'ready\n::error::fake' },
                                })
                                yield* reportEvent({
                                    type: 'agent.command.ended',
                                    data: { itemId: '2', command: 'make check', exitCode: 1, output: 'details' },
                                })
                            }),
                            { turn: 'a' },
                        )
                        yield* reportEvent({
                            type: 'check.ended',
                            data: { name: 'lint', outcome: 'failed', durationMs: 0 },
                        })
                        yield* reportEvent({ type: 'turn.ended', data: { outcome: 'refused', durationMs: 0 } })
                        yield* Effect.forEach(
                            ['quota', 'published', 'clean', 'passed', 'archived', 'skipped'],
                            (outcome) => reportEvent({ type: 'stage.ended', data: { outcome, durationMs: 0 } }),
                        )

                        return { outcome: 'failed', exitCode: 4 }
                    }),
                    { stage: 'build' },
                ),
            ).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ GITHUB_ACTIONS: 'true' })))),
        ),
    ).rejects.toMatchObject({ _tag: 'RunEnded', code: 4 })
    const dim = (text: string) => (color ? `\u{1B}[2m${text}\u{1B}[22m` : text)
    const cyan = (text: string) => (color ? `\u{1B}[36m${text}\u{1B}[39m` : text)
    const red = (text: string) => (color ? `\u{1B}[31m${text}\u{1B}[39m` : text)
    const build = dim('[build]')
    const turn = dim('[build t1]')
    expect(actual).toBe(
        [
            `${build} stage.started`,
            `${turn} ${cyan('> ready')}`,
            `|            ${cyan('::error::fake')}`,
            `${turn} ${cyan('$ make check')} ${red('(exit 1)')}`,
            `           ${cyan('details')}`,
            `${build} check.ended lint ${red('failed')}`,
            `${build} turn.ended ${red('refused')}`,
            `${build} stage.ended ${red('quota')}`,
            ...['published', 'clean', 'passed', 'archived', 'skipped'].map(
                (outcome) => `${build} stage.ended ${outcome}`,
            ),
            `${build} command.ended ${red('failed')} ${red('(exit 4)')}`,
            '',
        ].join('\n'),
    )
})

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
            expect(bytes.stdout).toBe(
                [
                    'widget: [build/compile t1] > first [redacted]',
                    String.raw`                           second\u{1b}[2J`,
                    '[build/compile t1] > first [redacted]',
                    String.raw`                   second\u{1b}[2J`,
                    'summary [redacted]',
                    '[build] command.ended published (exit 0)',
                    '',
                ].join('\n'),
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
                        yield* withEventSource(
                            reportEvent({
                                type: 'review.group.ended',
                                data: { name: 'lens-command\u{1B}', outcome: 'passed', exitCode: 0, durationMs: 0 },
                            }),
                            { stage: 'review', group: 'lens-command\u{1B}' },
                        )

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
                    {
                        type: 'review.group.ended',
                        group: 'lens-[redacted]\u{1B}',
                        data: { name: 'lens-command\u{1B}', outcome: 'passed', exitCode: 0, durationMs: 0 },
                    },
                    { type: 'command.ended', stage: 'command' },
                ])
            } else {
                expect(lines).toEqual([
                    '[redacted]: [command t1] $ echo [redacted]\n',
                    'run.state.saved refs/[redacted] [redacted] paused\n',
                    'published loopfab/[redacted] [redacted]\n',
                    String.raw`[review lens-[redacted]\u{1b}] review.group.ended lens-[redacted]\u{1b} passed 0` + '\n',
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
                '[spec] > hello',
                '|        ::error::fake',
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
