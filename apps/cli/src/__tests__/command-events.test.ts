import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

import { NodeServices } from '@effect/platform-node'
import { describe, expect, it } from '@effect/vitest'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { ConfigProvider, Effect, Layer, Option, Terminal } from 'effect'
import { Command } from 'effect/cli'
import { vi } from 'vitest'

import { makeCli } from '../command.ts'

import { IMAGE, repositoryFixture, temporaryDirectory, write } from './fixture.ts'
import { pipedBuildFixture } from './piped-build.ts'

const { FORCE_COLOR: _forceColor, ...childEnv } = process.env

describe('JSON command output', () => {
    const modes = ['file', 'terminal', 'separator'] as const

    it.effect.each(modes)('keeps questions and %s answers working', (mode, context) =>
        Effect.gen(function* () {
            const { repository, request } = repositoryFixture(context)
            const cwd = vi.spyOn(process, 'cwd').mockReturnValue(repository)
            context.onTestFinished(() => cwd.mockRestore())
            const question = { question: 'Choose a widget.', options: ['left', 'right'] }
            const received: Option.Option<string>[] = []
            let prompt = ''
            const bytes = { stdout: '', stderr: '' }
            const cli = Command.runWith(
                makeCli(
                    {
                        build: () => Effect.die('unexpected build'),
                        archive: () => Effect.die('unexpected archive'),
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
                                ...(Option.isNone(input.answers)
                                    ? { _tag: 'questions' as const, questions: [question] }
                                    : { _tag: 'no-changes' as const }),
                            })
                        },
                        ask:
                            mode === 'terminal'
                                ? Option.some(() =>
                                      Effect.gen(function* () {
                                          const terminal = yield* Terminal.Terminal
                                          yield* terminal.display('Answer 1').pipe(Effect.orDie)

                                          return [yield* terminal.readLine]
                                      }),
                                  )
                                : Option.none(),
                    },
                    (channel, text) =>
                        Effect.sync(() => {
                            bytes[channel] += text
                        }),
                ),
                {
                    version: '0.0.0',
                    renderErrors: false,
                },
            )

            const issue = mode === 'separator' ? '--' : "issues/with space '$(exit 99)'/fix-widget.md"
            rmSync(join(repository, request.issue))
            write(repository, issue, '---\nid: fix-widget\n---\nFix the widget.\n')
            const key = "fake'key"
            const args = ['spec', '--json', '--model', `model ${key}\tvalue`, '--agent-image', IMAGE, '--', issue]
            const run = (argv: string[]) =>
                cli(argv).pipe(
                    Effect.updateService(Terminal.Terminal, (terminal) => ({
                        ...terminal,
                        readLine: Effect.succeed('left'),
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
                    code: 4,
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
                        questions: [{ ...question, number: 1 }],
                        rerunArgs: expect.arrayContaining(['loopfab', 'spec', '--json', '--answers', '<file>', issue]),
                    }),
                }),
            )
            const { rerun, rerunArgs } = events.find(({ type }) => type === 'question.asked').data
            const shell = spawnSync('bash', ['-c', `loopfab() { printf '%s\\n' "$@"; }; ${rerun}`], {
                encoding: 'utf8',
            })
            expect(rerunArgs.slice(-4)).toEqual(['--answers', '<file>', '--', issue])
            expect(rerunArgs).toContain('model [redacted]\tvalue')

            if (mode !== 'terminal') {
                expect(bytes.stderr).toContain('answer: write the answers to a file and run `' + rerun + '`')
            }

            expect(shell.status).toBe(0)
            expect(shell.stdout.trimEnd().split('\n')).toEqual(rerunArgs.slice(1))
            expect(events.at(-1)).toMatchObject({
                type: 'command.ended',
                data: { exitCode: 4, outcome: 'no-changes' },
            })
        }),
    )

    it.effect.each([false, true])('reports the workflow work item (save fails: %s)', (saveFails, context) =>
        Effect.gen(function* () {
            const { repository, request } = repositoryFixture(context)
            const cwd = vi.spyOn(process, 'cwd').mockReturnValue(repository)
            context.onTestFinished(() => cwd.mockRestore())
            const lines: string[] = []
            const cli = Command.runWith(
                makeCli(
                    {
                        build: (input) =>
                            Effect.sync(() => {
                                if (saveFails) {
                                    write(repository, '.git/refs/loopfab/runs/workflow/fix-widget.lock', '')
                                }

                                return { _tag: 'no-changes', id: input.workItem.id, base: input.base, checks: [] }
                            }),
                        archive: () => Effect.die('unexpected archive'),
                        review: () => Effect.die('unexpected review'),
                        spec: () => Effect.die('unexpected spec'),
                        ask: Option.none(),
                    },
                    (channel, text) =>
                        Effect.sync(() => {
                            if (channel === 'stdout') {
                                lines.push(text)
                            }
                        }),
                ),
                { version: '0.0.0', renderErrors: false },
            )

            const result = yield* cli([
                'run',
                'fix',
                request.issue,
                '--json',
                '--check',
                'true',
                '--model',
                'model-a',
                '--agent-image',
                IMAGE,
            ]).pipe(
                Effect.provide(
                    Layer.mergeAll(
                        NodeServices.layer,
                        makeSandboxFake().layer,
                        ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENAI_API_KEY: 'fake-key' })),
                    ),
                ),
                Effect.flip,
            )

            const exitCode = saveFails ? 1 : 4
            expect(result).toMatchObject({ _tag: 'RunEnded', code: exitCode })
            const events = lines.map((line) => JSON.parse(line))
            expect(events).toContainEqual(
                expect.objectContaining({
                    type: 'stage.ended',
                    stage: 'build',
                    step: 'build',
                    data: { outcome: 'no-changes' },
                }),
            )
            expect(events.at(-1)).toMatchObject({
                type: 'command.ended',
                workItem: 'fix-widget',
                data: { exitCode, outcome: saveFails ? 'failed' : 'stop' },
            })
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
    expect(events.at(-1)).toMatchObject({ type: 'command.ended', data: { outcome: 'quota', exitCode: 3 } })
}, 15_000)
