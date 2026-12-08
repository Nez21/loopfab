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

describe('loopfab status', () => {
    it('prints each line once without extra arguments', (context) => {
        const { repository } = repositoryFixture(context)

        expect(execFileSync('node', [MAIN, 'status'], { cwd: repository, encoding: 'utf8' })).toBe('no runs recorded\n')
    })
})

describe('loopfab review', () => {
    it('refuses to review without an API key before any VM starts', (context) => {
        const { repository } = repositoryFixture(context)
        const { OPENAI_API_KEY: _key, ...env } = process.env
        const result = spawnSync('node', [MAIN, 'review', 'fix-widget'], { cwd: repository, encoding: 'utf8', env })

        expect(result.status).toBe(2)
        expect(result.stderr).toBe('refused: set OPENAI_API_KEY to the API key\n')
    })

    it('exits 2 when nothing was built', (context) => {
        const { repository } = repositoryFixture(context)
        const result = spawnSync('node', [MAIN, 'review', 'fix-widget', '--preview'], {
            cwd: repository,
            encoding: 'utf8',
        })

        expect(result.status).toBe(2)
        expect(result.stderr).toBe('refused: no build run recorded for fix-widget\n')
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
            const cli = Command.runWith(
                makeCli({
                    build: () => Effect.die('not a build'),
                    archive: () => Effect.die('not an archive'),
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
                }),
                { version: '0.0.0', renderErrors: false },
            )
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

            const resume = `paused: rerun \`loopfab spec ${request.issue} --review\` to continue`
            expect(yield* run([...args, '--review'])).toMatchObject({ _tag: 'RunEnded', code: 3 })
            expect(inputs[1]?.finalReview).toBe(true)
            expect(output).toContain(resume)

            output.length = 0
            expect(yield* run(args)).toMatchObject({ _tag: 'RunEnded', code: 3 })
            expect(inputs[2]).not.toHaveProperty('finalReview')
            expect(output).toContain(resume)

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
            expect(output).toContain(
                `answer: write the answers to a file and run \`loopfab spec ${request.issue} --review --answers <file>\``,
            )
        }),
    )
})
