import { describe, expect, it } from '@effect/vitest'
import { runBuild } from '@loopfab/build'
import { AgentError, Quota, RunState } from '@loopfab/contracts'
import type { Agent } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { runSpec } from '@loopfab/spec'
import { makeGitRunState } from '@loopfab/state-gitref'
import { Effect, Option } from 'effect'

import type { Build } from '../run.ts'
import { runIssue } from '../run.ts'
import { specIssue } from '../spec.ts'
import type { SpecStation } from '../spec.ts'
import { showStatus } from '../status.ts'

import { buildFake, repositoryFixture, temporaryDirectory, write } from './fixture.ts'

const sandbox = makeSandboxFake({
    scripts: [
        { argv: ['git'], reply: {} },
        { argv: ['rm'], reply: {} },
    ],
}).layer

const station =
    (turn: Agent['Service']['run']): Build =>
    (input) =>
        runBuild({ ...input, bindAgent: () => makeAgentFake(turn) })

const quota = station(() => Effect.fail(new Quota()))
const crash = station(() => Effect.fail(new AgentError({ reason: 'runtime' })))
const specQuota: SpecStation = (input) =>
    runSpec({ ...input, bindAgent: () => makeAgentFake(() => Effect.fail(new Quota())) })

const noChanges = buildFake((input) => ({
    _tag: 'no-changes',
    id: input.workItem.id,
    base: input.base,
    checks: [],
    candidates: [],
}))

describe('recorded runs', () => {
    it.effect('continues a paused run from its base despite a moved HEAD and a dirty worktree', (context) =>
        Effect.gen(function* () {
            const { git, repository, request, base } = repositoryFixture(context)
            const first = yield* runIssue(request, quota)

            expect(first).toMatchObject({ resumed: false, result: { outcome: { _tag: 'quota' } } })
            write(repository, 'moved.txt', 'moved\n')
            git('add', 'moved.txt')
            git('commit', '-m', 'moved')
            write(repository, 'tracked.txt', 'dirty\n')

            const second = yield* runIssue(request, noChanges.build)

            expect(second.resumed).toBe(true)
            expect(noChanges.inputs.at(-1)?.base).toBe(base)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses a finished run and names its outcome', (context) =>
        Effect.gen(function* () {
            const { request } = repositoryFixture(context)
            yield* runIssue(request, crash)

            const error = yield* Effect.flip(runIssue(request, noChanges.build))

            expect(error.reason).toContain('run fix-widget already finished (agent-error: runtime)')
            expect(error.reason).toContain('git update-ref -d refs/loopfab/runs/build/fix-widget')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses to continue a run whose issue changed', (context) =>
        Effect.gen(function* () {
            const { repository, request } = repositoryFixture(context)
            yield* runIssue(request, quota)
            write(repository, 'issues/fix-widget.md', 'Fix the widget differently.\n')

            const error = yield* Effect.flip(runIssue(request, noChanges.build))

            expect(error.reason).toBe('the issue changed since run fix-widget started')
        }).pipe(Effect.provide(sandbox)),
    )
})

describe('showStatus', () => {
    it.effect('lists runs with their status and outcome', (context) =>
        Effect.gen(function* () {
            const { git, repository, request } = repositoryFixture(context)

            expect(yield* showStatus(repository, Option.none())).toEqual(['no runs recorded'])
            expect(yield* showStatus(repository, Option.none(), Option.some('review'))).toEqual([
                'no review runs recorded',
            ])

            yield* runIssue(request, quota)
            git('add', 'issues')
            git('commit', '-m', 'issue')
            write(repository, 'issues/other.md', 'Another.\n')
            yield* runIssue({ ...request, issue: 'issues/other.md' }, crash)

            expect(yield* showStatus(repository, Option.none())).toEqual([
                'build\tfix-widget\tpaused\tquota',
                'build\tother\tfinished\tagent-error: runtime',
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('shows one run with the commands that show its history', (context) =>
        Effect.gen(function* () {
            const { repository, request, base } = repositoryFixture(context)
            yield* runIssue(request, quota)

            expect(yield* showStatus(repository, Option.some('fix-widget'))).toEqual([
                'run: fix-widget',
                'stage: build',
                'status: paused',
                `base: ${base}`,
                'checkpoint: none',
                'outcome: quota',
                'history: git log refs/loopfab/runs/build/fix-widget',
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('shows the changed tests and kept candidate of a build', (context) =>
        Effect.gen(function* () {
            const { repository, base } = repositoryFixture(context)
            const commit = 'c'.repeat(40)
            const progress = {
                version: 1,
                base,
                issue: 'fixture',
                checks: [],
                pending: Option.getOrNull(Option.none()),
                candidates: [{ commit, changedTests: ['src/__tests__/widget.test.ts'] }],
                outcome: { _tag: 'gate-changed', path: 'package.json' },
            }

            yield* Effect.gen(function* () {
                const state = yield* RunState
                const files = new Map([['progress.json', new TextEncoder().encode(JSON.stringify(progress))]])
                yield* state.save('fix-widget', { status: 'finished', checkpoint: Option.none(), files }, Option.none())
            }).pipe(Effect.provide(makeGitRunState(repository, 'build')))

            expect(yield* showStatus(repository, Option.some('fix-widget'))).toEqual([
                'run: fix-widget',
                'stage: build',
                'status: finished',
                `base: ${base}`,
                'checkpoint: none',
                'outcome: gate-changed: package.json',
                'changed existing tests:',
                '- src/__tests__/widget.test.ts',
                `candidate: refs/loopfab/candidates/build/fix-widget/${commit}`,
                'history: git log refs/loopfab/runs/build/fix-widget',
            ])
        }),
    )

    it.effect('lists and shows the runs of every stage', (context) =>
        Effect.gen(function* () {
            const { repository, request, base, git } = repositoryFixture(context)
            const { check: _check, maxRepairs: _maxRepairs, ...agent } = request
            yield* runIssue(request, quota)
            const specRequest = {
                ...agent,
                checkTimeoutSeconds: Option.some(1),
                maxRepairs: Option.some(0),
                maxQuestionRounds: Option.some(1),
                answers: Option.none(),
            }
            yield* specIssue(specRequest, specQuota)

            const reference = 'refs/loopfab/runs/spec/fix-widget'
            const revision = git('rev-parse', reference)
            const refused = yield* Effect.flip(
                specIssue({ ...specRequest, finalReview: true }, () => Effect.die('unexpected station call')),
            )
            expect(refused).toMatchObject({ _tag: 'Refused', reason: 'run fix-widget did not request final review' })
            expect(git('rev-parse', reference)).toBe(revision)

            expect(yield* showStatus(repository, Option.none())).toEqual([
                'spec\tfix-widget\tpaused\tquota',
                'build\tfix-widget\tpaused\tquota',
            ])
            const listing = yield* showStatus(repository, Option.none())

            for (const stage of ['spec', 'build']) {
                expect(yield* showStatus(repository, Option.none(), Option.some(stage))).toEqual(
                    listing.filter((line) => line.startsWith(`${stage}\t`)),
                )
            }

            expect(yield* showStatus(repository, Option.some('fix-widget'))).toEqual([
                'run: fix-widget',
                'stage: spec',
                'status: paused',
                `base: ${base}`,
                'checkpoint: none',
                'outcome: quota',
                'final review: not requested',
                'history: git log refs/loopfab/runs/spec/fix-widget',
                '',
                'run: fix-widget',
                'stage: build',
                'status: paused',
                `base: ${base}`,
                'checkpoint: none',
                'outcome: quota',
                'history: git log refs/loopfab/runs/build/fix-widget',
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('shows the planning brief and pending alignment question without validation results', (context) =>
        Effect.gen(function* () {
            const { repository, base } = repositoryFixture(context)
            const progress = {
                version: 1,
                base,
                issue: 'fixture',
                checks: [],
                problems: [],
                finalReview: false,
                planning: { phase: 'alignment', brief: 'Keep the existing widget API.' },
                pending: Option.getOrNull(Option.none()),
                reviewing: false,
                outcome: { _tag: 'questions' },
            }
            const interview = { version: 1, pending: [{ question: 'Do you agree with the brief?' }], rounds: [] }

            yield* Effect.gen(function* () {
                const state = yield* RunState
                const encoder = new TextEncoder()
                const files = new Map([
                    ['progress.json', encoder.encode(JSON.stringify(progress))],
                    ['interview.json', encoder.encode(JSON.stringify(interview))],
                ])
                yield* state.save('fix-widget', { status: 'paused', checkpoint: Option.none(), files }, Option.none())
            }).pipe(Effect.provide(makeGitRunState(repository, 'spec')))

            const lines = yield* showStatus(repository, Option.some('fix-widget'))
            expect(lines).toEqual([
                'run: fix-widget',
                'stage: spec',
                'status: paused',
                `base: ${base}`,
                'checkpoint: none',
                'outcome: questions: 1 pending',
                'planning phase: alignment',
                'planning brief:\n[spec] Keep the existing widget API.',
                'final review: not requested',
                'pending questions:',
                '[spec] 1. Do you agree with the brief?',
                'history: git log refs/loopfab/runs/spec/fix-widget',
            ])
        }),
    )

    it.effect('groups final review summaries and progress by candidate and stage', (context) =>
        Effect.gen(function* () {
            const { repository, base } = repositoryFixture(context)
            const previous = 'a'.repeat(40)
            const current = 'b'.repeat(40)
            const progress = {
                version: 1,
                base,
                issue: 'fixture',
                checks: [],
                problems: [],
                pending: Option.getOrNull(Option.none()),
                reviewing: true,
                outcome: { _tag: 'quota' },
                finalReview: true,
                reviewCandidate: current,
                reviewStages: [
                    { name: 'Comprehension', assignments: ['comprehension'] },
                    { name: 'Critic', assignments: ['design-critic', 'structural'] },
                    { name: 'Intermediate Zoom Out', assignments: ['intermediate'] },
                ],
                reviews: [
                    {
                        tree: previous,
                        reviewer: 'comprehension',
                        result: {
                            _tag: 'complete',
                            findings: [],
                            proposed: 'Prior proposal.',
                            existingSystem: 'No widgets.',
                        },
                    },
                    { tree: previous, reviewer: 'design-critic', result: { _tag: 'complete', findings: [] } },
                    { tree: previous, reviewer: 'structural', result: { _tag: 'complete', findings: [] } },
                    {
                        tree: previous,
                        reviewer: 'intermediate',
                        result: { _tag: 'complete', findings: [], falseCompromise: 'Conflicting constraints.' },
                    },
                    {
                        tree: current,
                        reviewer: 'comprehension',
                        result: {
                            _tag: 'complete',
                            findings: [],
                            proposed: 'Add a widget.',
                            existingSystem: 'No widgets.',
                        },
                    },
                    { tree: current, reviewer: 'design-critic', result: { _tag: 'complete', findings: [] } },
                ],
            }

            yield* Effect.gen(function* () {
                const state = yield* RunState
                const files = new Map([['progress.json', new TextEncoder().encode(JSON.stringify(progress))]])
                yield* state.save('fix-widget', { status: 'paused', checkpoint: Option.none(), files }, Option.none())
            }).pipe(Effect.provide(makeGitRunState(repository, 'spec')))

            const lines = yield* showStatus(repository, Option.some('fix-widget'))
            expect(lines.slice(lines.indexOf('final review: requested'), -1)).toEqual([
                'final review: requested',
                `review candidate: ${current}`,
                `review candidate ${previous} (previous):`,
                '  Comprehension: 1/1 complete',
                '    comprehension: complete (0 findings)',
                '      Proposed: Prior proposal.',
                '      Existing system: No widgets.',
                '  Critic: 2/2 complete',
                '    design-critic: complete (0 findings)',
                '    structural: complete (0 findings)',
                '  Intermediate Zoom Out: 1/1 complete',
                '    intermediate: complete (0 findings)',
                '      False compromise: Conflicting constraints.',
                `review candidate ${current} (current):`,
                '  Comprehension: 1/1 complete',
                '    comprehension: complete (0 findings)',
                '      Proposed: Add a widget.',
                '      Existing system: No widgets.',
                '  Critic: 1/2 complete',
                '    design-critic: complete (0 findings)',
                '    structural: pending',
                '  Intermediate Zoom Out: 0/1 complete',
                '    intermediate: pending',
            ])
        }),
    )

    it.effect('fails for an unknown run and outside a repository', (context) =>
        Effect.gen(function* () {
            const { repository } = repositoryFixture(context)

            expect(yield* Effect.flip(showStatus(repository, Option.some('missing')))).toMatchObject({
                _tag: 'UnknownRun',
                id: 'missing',
            })
            expect(yield* Effect.flip(showStatus(temporaryDirectory(context), Option.none()))).toMatchObject({
                _tag: 'Refused',
            })
        }),
    )
})
