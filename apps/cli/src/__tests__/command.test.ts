import { execFileSync, spawnSync } from 'node:child_process'
import { join } from 'node:path'

import { NodeServices } from '@effect/platform-node'
import { describe, expect, it } from '@effect/vitest'
import { Quota } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { runSpec } from '@loopfab/spec'
import type { SpecInput } from '@loopfab/spec'
import { ConfigProvider, Console, Effect, Layer, Option } from 'effect'
import { Command } from 'effect/cli'
import { vi } from 'vitest'

import { makeCli } from '../command.ts'

import { IMAGE, repositoryFixture, write } from './fixture.ts'

const MAIN = join(import.meta.dirname, '..', 'main.ts')
const { FORCE_COLOR: _forceColor, ...childEnv } = process.env

describe('loopfab status', () => {
    it('prints each line once without extra arguments', (context) => {
        const { repository } = repositoryFixture(context)

        expect(execFileSync('node', [MAIN, 'status'], { cwd: repository, encoding: 'utf8' })).toBe('no runs recorded\n')
    })
})

describe('invalid arguments', () => {
    it('keeps stdout free of help text with --json', () => {
        const result = spawnSync('node', [MAIN, 'build', '--json', '--bogus'], { encoding: 'utf8', env: childEnv })

        expect(result.status).toBe(1)
        expect(result.stdout).toBe('')
        expect(result.stderr).toContain('USAGE')
        expect(result.stderr).toContain('Unrecognized flag: --bogus')
    })

    it('prints help on stdout without --json', () => {
        const result = spawnSync('node', [MAIN, 'build', '--bogus'], { encoding: 'utf8', env: childEnv })

        expect(result.stdout).toContain('USAGE')
        expect(result.stderr).toContain('Unrecognized flag: --bogus')
    })
})

describe('loopfab review', () => {
    it('refuses to review without an API key before any VM starts', (context) => {
        const { repository } = repositoryFixture(context)
        const { OPENAI_API_KEY: _key, ...env } = childEnv
        const result = spawnSync('node', [MAIN, 'review', 'fix-widget'], { cwd: repository, encoding: 'utf8', env })

        expect(result.status).toBe(2)
        expect(result.stderr).toBe('refused: set OPENAI_API_KEY to the API key\n')
    })

    it('exits 2 when nothing was built', (context) => {
        const { repository } = repositoryFixture(context)
        const result = spawnSync('node', [MAIN, 'review', 'fix-widget', '--preview'], {
            cwd: repository,
            encoding: 'utf8',
            env: childEnv,
        })

        expect(result.status).toBe(2)
        expect(result.stderr).toBe('refused: no build run recorded for fix-widget\n')
    })
})

describe('loopfab verify', () => {
    it('takes the work item as its only argument', (context) => {
        const { repository } = repositoryFixture(context)
        const result = spawnSync('node', [MAIN, 'verify', 'fix-widget', '--acceptance', 'node --test'], {
            cwd: repository,
            encoding: 'utf8',
            env: childEnv,
        })

        expect(result.status).toBe(2)
        expect(result.stderr).toBe('refused: set OPENAI_API_KEY to the API key\n')
    })
})

describe('loopfab build --feedback', () => {
    it.for([
        { $name: 'blank', text: ' \n', reason: 'is empty' },
        { $name: 'too large', text: 'x'.repeat(64 * 1024 + 1), reason: 'is larger than 65536 bytes' },
    ])('refuses $$name feedback before any VM starts', ({ text, reason }, context) => {
        const { repository } = repositoryFixture(context)
        write(repository, 'feedback.txt', text)
        const result = spawnSync('node', [MAIN, 'build', 'issues/fix-widget.md', '--feedback', 'feedback.txt'], {
            cwd: repository,
            encoding: 'utf8',
        })

        expect(result.status).toBe(2)
        expect(result.stderr).toBe(`refused: feedback file feedback.txt ${reason}\n`)
    })
})

describe('loopfab spec', () => {
    it.effect('accepts a bare review switch, retains it on resume, and rejects old values', (context) =>
        Effect.gen(function* () {
            const { repository, request, git } = repositoryFixture(context)
            const cwd = vi.spyOn(process, 'cwd').mockReturnValue(repository)
            context.onTestFinished(() => cwd.mockRestore())
            const inputs: SpecInput[] = []
            let agentCalls = 0
            const output: string[] = []
            const cli = (argv: string[]) =>
                Command.runWith(
                    makeCli(
                        {
                            build: () => Effect.die('not a build'),
                            archive: () => Effect.die('not an archive'),
                            verify: () => Effect.die('not a verify'),
                            review: () => Effect.die('not a review'),
                            spec: (input) => {
                                inputs.push(input)

                                if (inputs.length === 1) {
                                    return Effect.succeed({
                                        _tag: 'no-changes',
                                        id: input.workItem.id,
                                        base: input.base,
                                        checks: [],
                                        reviews: [],
                                        finalReview: false,
                                        reviewCandidate: undefined,
                                        reviewStages: [],
                                    })
                                }

                                if (inputs.length === 4) {
                                    return Effect.succeed({
                                        _tag: 'questions',
                                        id: input.workItem.id,
                                        base: input.base,
                                        checks: [],
                                        reviews: [],
                                        finalReview: true,
                                        reviewCandidate: undefined,
                                        reviewStages: [],
                                        questions: [{ question: 'Do you agree?' }],
                                    })
                                }

                                return runSpec({
                                    ...input,
                                    bindAgent: () =>
                                        makeAgentFake(() => {
                                            agentCalls++

                                            return Effect.fail(new Quota())
                                        }),
                                })
                            },
                            ask: Option.none(),
                        },
                        undefined,
                        argv,
                    ),
                    { version: '0.0.0', renderErrors: false },
                )(argv)
            const args = ['spec', request.issue, '--model', 'fixture', '--agent-image', IMAGE]
            const testConsole: Console.Console = Object.assign(Object.create(console), {
                log: (line: string) => {
                    output.push(line)
                },
                error: (line: string) => {
                    output.push(line)
                },
            })
            const services = Layer.mergeAll(
                NodeServices.layer,
                makeSandboxFake({
                    scripts: [
                        { argv: ['git'], reply: {} },
                        { argv: ['rm'], reply: {} },
                    ],
                }).layer,
                ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENAI_API_KEY: 'fixture' })),
            )
            const run = (argv: string[]) =>
                cli(argv).pipe(
                    Effect.provide(services),
                    Effect.provideService(Console.Console, testConsole),
                    Effect.flip,
                )

            expect(yield* run(args)).toMatchObject({ _tag: 'RunEnded', code: 4 })
            expect(inputs[0]).not.toHaveProperty('finalReview')

            const command = `'loopfab' 'spec' 'issues/fix-widget.md' '--model' '[redacted]' '--agent-image' '${IMAGE}'`
            expect(yield* run([...args, '--review'])).toMatchObject({ _tag: 'RunEnded', code: 3 })
            expect(inputs[1]?.finalReview).toBe(true)
            expect(output).toEqual(expect.arrayContaining(['paused: rerun `' + command + " '--review'` to continue"]))

            output.length = 0
            expect(yield* run(args)).toMatchObject({ _tag: 'RunEnded', code: 3 })
            expect(inputs[2]).not.toHaveProperty('finalReview')
            expect(output).toEqual(expect.arrayContaining(['paused: rerun `' + command + " '--review'` to continue"]))

            output.length = 0
            const reference = 'refs/loopfab/runs/spec/fix-widget'
            const revision = git('rev-parse', reference)

            for (const obsolete of ['full', 'default']) {
                expect(yield* run([...args, '--review', obsolete])).toMatchObject({
                    _tag: 'ShowHelp',
                    errors: [{ _tag: 'UnexpectedArgument', arguments: [obsolete] }],
                })
            }

            expect(inputs).toHaveLength(3)
            expect(agentCalls).toBe(2)
            expect(git('rev-parse', reference)).toBe(revision)

            expect(yield* run(args)).toMatchObject({ _tag: 'RunEnded', code: 5 })
            expect(inputs[3]).not.toHaveProperty('finalReview')
            expect(output).toEqual(
                expect.arrayContaining([
                    'answer: write the answers to a file and run `' + command + " '--review' '--answers' '<file>'`",
                ]),
            )
        }),
    )
})
