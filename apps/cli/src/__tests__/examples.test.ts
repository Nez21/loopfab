import { readFileSync } from 'node:fs'

import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { loadBenchmark } from '../benchmarks.ts'
import { decodeConfig, protectedOf, workflowsOf } from '../config.ts'
import { loadInstructions } from '../instructions.ts'
import { loadScorers } from '../scorers.ts'
import { DEFAULTS } from '../settings.ts'
import { loadSkills } from '../skills.ts'
import { DEFAULT_MAX_STEPS } from '../workflow.ts'

import { repositoryFixture, write } from './fixture.ts'

const example = (path: string) => readFileSync(new URL(`../../../../examples/${path}`, import.meta.url), 'utf8')

describe('configuration examples', () => {
    it.effect('decodes the minimal example', () =>
        Effect.gen(function* () {
            const config = yield* decodeConfig(example('minimal/.loopfab/config.yaml'))

            expect(config.build?.check?.command).toBe('npm test')
        }),
    )

    it.effect('decodes the full example with the documented defaults', () =>
        Effect.gen(function* () {
            const config = yield* decodeConfig(example('full/.loopfab/config.yaml'))

            expect(config.agent?.timeoutSeconds).toBe(DEFAULTS.agentTimeoutSeconds)
            expect(config.transcripts).toBe(true)
            expect(config.review?.agent).toEqual({ memoryMib: 4096, allow: [] })
            expect(config.build?.check?.timeoutSeconds).toBe(DEFAULTS.buildCheckTimeoutSeconds)
            expect(config.build?.maxRepairs).toBe(DEFAULTS.maxRepairs)
            expect(protectedOf(config)).toEqual([
                '.github/',
                '**/*.config.*',
                '**/tsconfig*.json',
                '**/.npmrc',
                '.agents',
                '.agents/skills/',
                '.codex',
                '.codex/skills/',
            ])
            expect(config.spec?.check?.timeoutSeconds).toBe(DEFAULTS.specCheckTimeoutSeconds)
            expect(config.spec?.maxRepairs).toBe(DEFAULTS.maxRepairs)
            expect(config.spec?.maxQuestionRounds).toBe(DEFAULTS.maxQuestionRounds)
            expect(config.review?.maxFileLines).toBe(1500)
            expect(config.review?.rounds).toBe(DEFAULTS.reviewRounds)
            expect(config.review?.effort).toBe(DEFAULTS.reviewEffort)
            expect(config.verify?.acceptance?.timeoutSeconds).toBe(DEFAULTS.acceptanceTimeoutSeconds)
            expect(config.verify?.maxRepairs).toBe(DEFAULTS.verifyMaxRepairs)
            expect(config.score?.agent?.model).toBeDefined()
            expect(config.workflows?.['reviewed']?.maxSteps).toBe(DEFAULT_MAX_STEPS)
            expect(Object.keys(workflowsOf(config)).toSorted((left, right) => left.localeCompare(right))).toEqual([
                'audited',
                'feature',
                'fix',
                'gated',
                'reviewed',
            ])
            expect(config.workflows?.['audited']?.maxSteps).toBe(16)
            expect(config.workflows?.['audited']?.steps['audit']).toEqual({
                script: 'pnpm audit --audit-level high',
                allow: ['registry.npmjs.org:443'],
                timeoutSeconds: 120,
                on: { passed: 'verify', failed: 'repair' },
            })
            expect(config.workflows?.['gated']?.maxSteps).toBe(12)
            expect(config.workflows?.['gated']?.steps['approve']).toEqual({
                gate: 'approval',
                on: { approved: 'build', rejected: 'revise' },
            })
            expect(config.workflows?.['gated']?.steps['approve-data']).toEqual({
                gate: 'approval',
                when: { paths: ['migrations/', '**/schema.sql'] },
                on: { approved: 'verify', rejected: 'fix' },
            })
            expect(config.workflows?.['gated']?.steps['revise']?.on).toEqual({ published: 'approve' })
        }),
    )

    it.effect('loads the example stage instructions', (context) =>
        Effect.gen(function* () {
            const { repository, git } = repositoryFixture(context)
            const text = example('full/.loopfab/stages/review.md')
            write(repository, '.loopfab/stages/review.md', text)
            git('add', '.loopfab')
            git('commit', '-m', 'instructions')

            expect(yield* loadInstructions(repository, git('rev-parse', 'HEAD'))).toEqual({ review: text })
        }),
    )

    it.effect('loads the example skill', (context) =>
        Effect.gen(function* () {
            const { repository, git } = repositoryFixture(context)
            const path = '.loopfab/skills/@review/threat-model/SKILL.md'
            write(repository, path, example(`full/${path}`))
            git('add', '.loopfab')
            git('commit', '-m', 'skills')
            const { build, review } = yield* loadSkills(repository, git('rev-parse', 'HEAD'))

            expect(build).toBeUndefined()
            expect(review?.map((file) => file.path)).toEqual(['threat-model/SKILL.md'])
        }),
    )

    it.effect('loads the example scorers', (context) =>
        Effect.gen(function* () {
            const { repository, git } = repositoryFixture(context)
            const paths = ['scope', 'test-first'].map((name) => `.loopfab/scorers/${name}.md`)

            for (const path of paths) {
                write(repository, path, example(`full/${path}`))
            }

            git('add', '.loopfab')
            git('commit', '-m', 'scorers')

            expect(yield* loadScorers(repository, git('rev-parse', 'HEAD'))).toMatchObject([
                { name: 'scope', target: 'change', passingScore: 1 },
                { name: 'test-first', target: 'build', passingScore: 0.5 },
            ])
        }),
    )

    it.effect('loads the example benchmark suite', (context) =>
        Effect.gen(function* () {
            const { repository, git, base } = repositoryFixture(context)
            write(repository, 'test/empty-input.test.js', 'later\n')
            git('add', 'test')
            git('commit', '-m', 'solution')
            const solution = git('rev-parse', 'HEAD')
            const task = 'benchmarks/fixes/tasks/empty-input.md'
            const paths = [
                'config.yaml',
                'scorers/scope.md',
                'scorers/test-first.md',
                'benchmarks/fixes/suite.yaml',
                task,
            ]

            for (const path of paths) {
                write(
                    repository,
                    `.loopfab/${path}`,
                    example(`full/.loopfab/${path}`)
                        .replace('1'.repeat(40), () => base)
                        .replace('2'.repeat(40), () => solution),
                )
            }

            git('add', '.loopfab')
            git('commit', '-m', 'suite')

            expect(yield* loadBenchmark(repository, 'fixes')).toMatchObject({
                workflow: 'fix',
                trials: 3,
                scorers: ['scope'],
                tasks: [{ name: 'empty-input', base }],
                configurations: [{ name: 'current' }, { name: 'solo-review' }],
            })
        }),
    )
})
