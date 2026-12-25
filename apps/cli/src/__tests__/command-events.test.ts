import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

import { NodeServices } from '@effect/platform-node'
import { describe, expect, it } from '@effect/vitest'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Cause, ConfigProvider, Effect, Layer, Option, Queue, Terminal } from 'effect'
import { Command } from 'effect/cli'
import { vi } from 'vitest'

import { askInTerminal } from '../ask.ts'
import { makeCli } from '../command.ts'
import { shellCommand } from '../rerun.ts'

import { IMAGE, repositoryFixture, temporaryDirectory, write } from './fixture.ts'
import { pipedBuildFixture } from './piped-build.ts'

const {
    FORCE_COLOR: _forceColor,
    OPENAI_API_KEY: _key,
    OPENAI_BASE_URL: _baseUrl,
    LOOPFAB_MODEL: _model,
    LOOPFAB_AGENT_IMAGE: _image,
    LOOPFAB_DNS: _dns,
    LOOPFAB_DNS_ALLOW_PRIVATE: _dnsAllowPrivate,
    ...childEnv
} = process.env
const keyInput = (name: string, input?: string): Terminal.UserInput => ({
    key: { name, ctrl: false, meta: false, shift: false },
    input: Option.fromNullishOr(input),
})

const unexpectedStation = () => Effect.die('unexpected station')

describe('JSON command output', () => {
    const modes = ['file', 'terminal', 'separator', 'cancelled', 'repeat'] as const

    it.effect.each(modes)('keeps questions and %s answers working', (mode, context) =>
        Effect.gen(function* () {
            const { repository, request } = repositoryFixture(context)
            const cwd = vi.spyOn(process, 'cwd').mockReturnValue(repository)
            context.onTestFinished(() => cwd.mockRestore())
            const question = { question: 'Choose a widget.', options: ['left', 'right'] }
            const received: Option.Option<string>[] = []
            let prompt = ''
            const bytes = { stdout: '', stderr: '' }
            const cli = (argv: string[]) =>
                Command.runWith(
                    makeCli(
                        {
                            build: () => Effect.die('unexpected build'),
                            archive: () => Effect.die('unexpected archive'),
                            script: () => Effect.die('unexpected script'),
                            score: () => Effect.die('unexpected score'),
                            verify: () => Effect.die('unexpected verify'),
                            review: () => Effect.die('unexpected review'),
                            spec: (input) => {
                                received.push(input.answers)

                                return Effect.succeed({
                                    id: input.workItem.id,
                                    base: input.base,
                                    checks: [],
                                    reviews: [],
                                    finalReview: false,
                                    reviewCandidate: undefined,
                                    reviewStages: [],
                                    ...(mode === 'repeat' || Option.isNone(input.answers)
                                        ? {
                                              _tag: 'questions' as const,
                                              questions: [question],
                                              planning: { phase: 'alignment' as const, brief: 'A design brief' },
                                          }
                                        : { _tag: 'no-changes' as const }),
                                })
                            },
                            ask:
                                mode === 'terminal' || mode === 'cancelled'
                                    ? Option.some(askInTerminal)
                                    : Option.none(),
                        },
                        (channel, text) =>
                            Effect.sync(() => {
                                bytes[channel] += text
                            }),
                        argv,
                    ),
                    {
                        version: '0.0.0',
                        renderErrors: false,
                    },
                )(argv)

            const issue = mode === 'separator' ? '--' : "issues/with space '$(exit 99)'/fix-widget.md"
            rmSync(join(repository, request.issue))
            write(repository, issue, '---\nid: fix-widget\n---\nFix the widget.\n')
            const key = "fake'key"
            const model = mode === 'repeat' ? 'fixture-model' : `model ${key}\tvalue`
            const args = ['spec', '--json', '--model', model, '--agent-image', IMAGE, '--', issue]
            const run = (argv: string[]) =>
                cli(argv).pipe(
                    Effect.updateService(Terminal.Terminal, (terminal) => ({
                        ...terminal,
                        readInput: Effect.gen(function* () {
                            const queue = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>()

                            yield* mode === 'cancelled'
                                ? Queue.end(queue)
                                : Queue.offerAll(queue, [
                                      ...[...'left'].map((letter) => keyInput(letter, letter)),
                                      keyInput('return'),
                                  ])

                            return queue
                        }),
                        display: (text) =>
                            Effect.sync(() => {
                                prompt += text
                            }),
                    })),
                    Effect.provide(
                        Layer.mergeAll(
                            NodeServices.layer,
                            makeSandboxFake().layer,
                            ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENAI_API_KEY: key })),
                        ),
                    ),
                    Effect.flip,
                )

            if (mode === 'terminal') {
                expect(yield* run(args)).toMatchObject({ _tag: 'RunEnded', code: 4 })
                expect(received).toEqual([Option.none(), Option.some('1. Choose a widget.\nAnswer: left')])
                expect(bytes.stderr).toContain('Answer 1')
                expect(prompt).toBe('')
            } else if (mode === 'cancelled') {
                expect(yield* run(args)).toMatchObject({ _tag: 'RunEnded', code: 130 })
                expect(received).toEqual([Option.none()])
            } else {
                expect(yield* run(args)).toMatchObject({ _tag: 'RunEnded', code: 5 })
                const answers = temporaryDirectory(context)
                write(answers, 'answers.txt', 'left')
                const asked = bytes.stdout
                    .trimEnd()
                    .split('\n')
                    .map((line) => JSON.parse(line))
                    .find(({ type }) => type === 'question.asked')
                const resume: string[] = asked.data.rerunArgs
                expect(
                    yield* run(
                        resume
                            .slice(1)
                            .map((argument) => (argument === '<file>' ? join(answers, 'answers.txt') : argument)),
                    ),
                ).toMatchObject({
                    _tag: 'RunEnded',
                    code: mode === 'repeat' ? 5 : 4,
                })
                expect(received).toEqual([Option.none(), Option.some('left')])
            }

            const events = bytes.stdout
                .trimEnd()
                .split('\n')
                .map((line) => JSON.parse(line))
            expect(events).toContainEqual(
                expect.objectContaining({
                    type: 'question.asked',
                    stage: 'spec',
                    step: 'spec',
                    data: expect.objectContaining({
                        questions: [{ ...question, number: 1, context: 'A design brief' }],
                        rerunArgs: [
                            'loopfab',
                            ...args.slice(0, -2).map((argument) => argument.replaceAll(key, '[redacted]')),
                            '--answers',
                            '<file>',
                            '--',
                            issue,
                        ],
                    }),
                }),
            )
            const { rerun, rerunArgs } = events.findLast(({ type }) => type === 'question.asked').data
            expect(rerunArgs.slice(-2)).toEqual(['--', issue])
            expect(rerunArgs).toContain('<file>')
            expect(rerunArgs.join(' ')).not.toContain('answers.txt')

            if (mode === 'repeat') {
                expect(rerun).toContain("'--answers' '<file>'")
                expect(bytes.stderr).toContain("'--answers' '<file>'")
                expect(bytes.stderr).not.toContain('answers.txt')
            } else {
                expect(rerun).toBeUndefined()
                expect(rerunArgs).toContain('model [redacted]\tvalue')
            }

            if (mode === 'file' || mode === 'separator') {
                expect(bytes.stderr).toContain('The rerun command cannot be shown exactly.')
            }

            const data =
                mode === 'repeat'
                    ? { exitCode: 5, outcome: 'questions', rerunArgs }
                    : { exitCode: 4, outcome: 'no-changes' }
            expect(events.at(-1)).toMatchObject({
                type: 'command.ended',
                workItem: 'fix-widget',
                data: mode === 'cancelled' ? { exitCode: 130, outcome: 'interrupted' } : data,
            })
        }),
    )

    it.effect.each(['saved', 'locked', 'conflict', 'quota'] as const)(
        'reports the workflow work item (%s)',
        (mode, context) =>
            Effect.gen(function* () {
                const { repository, request } = repositoryFixture(context)
                const cwd = vi.spyOn(process, 'cwd').mockReturnValue(repository)
                context.onTestFinished(() => cwd.mockRestore())
                const lines: string[] = []
                const diagnostics: string[] = []
                const argv = [
                    'run',
                    'fix',
                    request.issue,
                    '--json',
                    '--check=true',
                    '--model',
                    'model-a',
                    '--agent-image',
                    IMAGE,
                ]
                const stageOutcome = mode === 'quota' ? 'quota' : 'no-changes'
                const cli = Command.runWith(
                    makeCli(
                        {
                            build: (input) =>
                                Effect.sync(() => {
                                    if (mode === 'conflict') {
                                        rmSync(join(repository, '.git/refs/loopfab/runs/workflow/fix-widget'))
                                    } else if (mode === 'locked') {
                                        write(repository, '.git/refs/loopfab/runs/workflow/fix-widget.lock', '')
                                    }

                                    return {
                                        _tag: stageOutcome,
                                        id: input.workItem.id,
                                        base: input.base,
                                        checks: [],
                                        candidates: [],
                                    }
                                }),
                            archive: () => Effect.die('unexpected archive'),
                            script: () => Effect.die('unexpected script'),
                            score: () => Effect.die('unexpected score'),
                            verify: () => Effect.die('unexpected verify'),
                            review: () => Effect.die('unexpected review'),
                            spec: () => Effect.die('unexpected spec'),
                            ask: Option.none(),
                        },
                        (channel, text) =>
                            Effect.sync(() => {
                                if (channel === 'stdout') {
                                    lines.push(text)
                                } else {
                                    diagnostics.push(text)
                                }
                            }),
                        argv,
                    ),
                    { version: '0.0.0', renderErrors: false },
                )

                const result = yield* cli(argv).pipe(
                    Effect.provide(
                        Layer.mergeAll(
                            NodeServices.layer,
                            makeSandboxFake().layer,
                            ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENAI_API_KEY: 'fake-key' })),
                        ),
                    ),
                    Effect.flip,
                )

                const exitCode = { saved: 4, quota: 3, conflict: 1, locked: 1 }[mode]

                if (mode === 'conflict') {
                    expect(diagnostics.join('')).toContain('the workflow record changed during the run')
                }

                expect(result).toMatchObject({ _tag: 'RunEnded', code: exitCode })
                const events = lines.map((line) => JSON.parse(line))
                expect(events).toContainEqual(
                    expect.objectContaining({
                        type: 'stage.ended',
                        stage: 'build',
                        step: 'build',
                        data: { outcome: stageOutcome, durationMs: expect.any(Number) },
                    }),
                )
                expect(events.at(-1)).toMatchObject({
                    type: 'command.ended',
                    workItem: 'fix-widget',
                    data: {
                        exitCode,
                        outcome: { saved: 'stop', quota: 'paused', conflict: 'failed', locked: 'failed' }[mode],
                        ...(mode !== 'saved' && { rerunArgs: ['loopfab', ...argv] }),
                    },
                })
            }),
    )

    it.effect('includes the resolved work item when workflow preflight refuses', (context) =>
        Effect.gen(function* () {
            const { repository, request } = repositoryFixture(context)
            const cwd = vi.spyOn(process, 'cwd').mockReturnValue(repository)
            context.onTestFinished(() => cwd.mockRestore())
            const events: unknown[] = []
            const argv = ['run', 'missing-workflow', request.issue, '--json']
            const cli = Command.runWith(
                makeCli(
                    {
                        spec: unexpectedStation,
                        build: unexpectedStation,
                        archive: unexpectedStation,
                        script: unexpectedStation,
                        score: unexpectedStation,
                        verify: unexpectedStation,
                        review: unexpectedStation,
                        ask: Option.none(),
                    },
                    (channel, text) =>
                        Effect.sync(() => {
                            if (channel === 'stdout') {
                                events.push(JSON.parse(text))
                            }
                        }),
                    argv,
                ),
                { version: '0.0.0', renderErrors: false },
            )
            const error = yield* cli(argv).pipe(
                Effect.provide(
                    Layer.mergeAll(
                        NodeServices.layer,
                        makeSandboxFake().layer,
                        ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENAI_API_KEY: 'fake-key' })),
                    ),
                ),
                Effect.flip,
            )
            expect(error).toMatchObject({ code: 2 })
            expect(events).toMatchObject([
                { type: 'command.ended', workItem: 'fix-widget', data: { outcome: 'refused', exitCode: 2 } },
            ])
        }),
    )
})

it('streams the build turn and resolvable checkpoint refs to a piped consumer', async (context) => {
    const { base, git, repository, request } = repositoryFixture(context)
    write(repository, 'tracked.txt', 'changed by agent\n')
    git('add', 'tracked.txt')
    git('commit', '-m', 'candidate')
    const commit = git('rev-parse', 'HEAD')
    const reference = 'refs/heads/loopfab-candidate'
    const bundle = join(repository, '.git', 'fixture.bundle')
    git('update-ref', reference, commit)
    git('bundle', 'create', bundle, reference, `^${base}`)
    git('update-ref', '-d', reference)
    git('reset', '--hard', base)

    const child = spawn(
        'node',
        [
            pipedBuildFixture,
            'build',
            request.issue,
            '--json',
            '--check',
            'true',
            '--model',
            'model-a',
            '--agent-image',
            IMAGE,
        ],
        {
            cwd: repository,
            env: {
                ...childEnv,
                OPENAI_API_KEY: 'fake-key',
                LOOPFAB_FIXTURE_BASE: base,
                LOOPFAB_FIXTURE_COMMIT: commit,
                LOOPFAB_FIXTURE_BUNDLE: bundle,
            },
            timeout: 10_000,
        },
    )
    context.onTestFinished(() => {
        child.kill()
    })
    const closed = once(child, 'close')
    let diagnostics = ''
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
        diagnostics += text
    })
    const lines = createInterface({ input: child.stdout })
    let isTranscript = false
    let wasTurnObserved = false
    let wasSaveObserved = false
    let hasStageEnded = false
    const events = []

    for await (const line of lines) {
        const event = JSON.parse(line)
        events.push(event)

        if (event.type === 'agent.message') {
            expect(event.data.text).toBe('Working\nnow')
            expect(child.exitCode).toBeNull()
            isTranscript = true
            child.stdin.write('transcript received\n')
        } else if (event.type === 'turn.ended' && event.data.outcome === 'succeeded') {
            expect(event).toMatchObject({ stage: 'build', step: 'build', workItem: 'fix-widget' })
            expect(hasStageEnded).toBe(false)
            wasTurnObserved = true
            child.stdin.write('turn received\n')
        } else if (event.type === 'run.state.saved' && event.data.status === 'paused') {
            expect(event).toMatchObject({
                stage: 'build',
                step: 'build',
                data: {
                    ref: 'refs/loopfab/runs/build/fix-widget',
                    checkpointRef: 'refs/loopfab/checkpoints/build/fix-widget',
                    checkpointCommit: commit,
                },
            })
            expect(child.exitCode).toBeNull()
            expect(hasStageEnded).toBe(false)
            expect(git('rev-parse', event.data.ref)).toBe(event.data.revision)
            expect(git('rev-parse', event.data.checkpointRef)).toBe(commit)
            wasSaveObserved = true
            child.stdin.end('save received\n')
        } else if (event.type === 'stage.ended') {
            hasStageEnded = true
        }
    }

    const [code] = await closed
    expect(code, diagnostics).toBe(3)
    expect([isTranscript, wasTurnObserved, wasSaveObserved, hasStageEnded]).toEqual([true, true, true, true])
    expect(events.at(-1)).toMatchObject({
        type: 'command.ended',
        data: {
            outcome: 'quota',
            exitCode: 3,
            rerunArgs: [
                'loopfab',
                'build',
                request.issue,
                '--json',
                '--check',
                'true',
                '--model',
                'model-a',
                '--agent-image',
                IMAGE,
            ],
        },
    })
}, 15_000)

it('round-trips quoted rerun arguments in POSIX sh', () => {
    const args = ['loopfab', 'review', "a'b", '--json', '$(exit 99)', '', 'two words']
    const rerun = shellCommand(args)
    const shell = spawnSync('sh', ['-c', `loopfab() { printf '%s\\n' "$@"; }; ${rerun}`], { encoding: 'utf8' })
    expect(shell.status).toBe(0)
    expect(shell.stdout).toBe(args.slice(1).join('\n') + '\n')
})
