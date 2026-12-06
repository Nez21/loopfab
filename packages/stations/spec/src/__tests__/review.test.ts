import { describe, expect, it } from '@effect/vitest'
import { makeRunStateFake } from '@loopfab/contracts/testing'
import { Effect, Option } from 'effect'

import { blockingFindings, loadRun, runSpec } from '../index.ts'

import { session, specFixture } from './fixture.ts'

const reviewers = [
    { id: 'behavior', prompt: 'Review behavior' },
    { id: 'task-readiness', prompt: 'Review task readiness' },
]
const path = 'specs/fixture/spec.md'
const draft = { [path]: '# Draft\n' }
const revised = { [path]: '# Revised draft\n' }
const clean = { report: '{"findings":[]}' }
const blocker = { severity: 'blocker', location: 'spec.md:1', message: 'Specify how replay works.' }
const report = (...findings: object[]) => ({ report: JSON.stringify({ findings }) })

const record = loadRun('fixture').pipe(Effect.map(Option.getOrThrow))

describe('Goldfish review', () => {
    it.effect('publishes the shared read-only candidate after independent reviews, even with a nit', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ files: { ...draft, 'planner-private.txt': 'private' } }], {
                review: {
                    reviewers,
                    turns: [
                        report({ severity: 'nit', location: 'spec.md', message: 'Prefer a shorter heading.' }),
                        clean,
                    ],
                },
            })
            const outcome = yield* runSpec(run.input).pipe(Effect.provide(run.layer))
            expect(outcome).toMatchObject({ _tag: 'published', branch: 'loopfab/spec/fixture' })
            const tree = run.git('rev-parse', 'loopfab/spec/fixture^{tree}')
            expect(run.reviewed).toMatchObject([
                { snapshot: tree, contents: draft[path], writable: false },
                { snapshot: tree, contents: draft[path], writable: false },
            ])
            expect(run.reviewed[1]?.prompt).not.toContain('Prefer a shorter heading.')
            expect(run.reviewerRestores).toEqual([])
            expect(run.git('diff', '--name-only', run.base, 'loopfab/spec/fixture')).toBe(path)
            expect(run.git('branch', '--list').trim()).toBe('loopfab/spec/fixture\n* main')
            expect((yield* record).reviews).toMatchObject([
                { tree, reviewer: 'behavior', result: { _tag: 'complete', findings: [{ severity: 'nit' }] } },
                { tree, reviewer: 'task-readiness', result: { _tag: 'complete', findings: [] } },
            ])
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect.each([
        ['no report', {}],
        ['malformed report', { report: '{"findings":[],"extra":true}' }],
    ] as const)('does not publish on %s', ([, turn], context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ files: draft }], { review: { reviewers, turns: [turn, turn, clean] } })
            const outcome = yield* runSpec(run.input).pipe(Effect.provide(run.layer))
            expect(outcome).toMatchObject({ _tag: 'review-failed', reason: 'incomplete-report' })
            expect(run.git('branch', '--list', 'loopfab/spec/fixture')).toBe('')
            expect((yield* record).reviews).toMatchObject([
                { reviewer: 'behavior', result: { _tag: 'incomplete', reason: 'report' } },
            ])
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('ends with the reviewer agent error', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ files: draft }], {
                review: { reviewers, turns: [clean, { fail: 'agent' }, { fail: 'agent' }] },
            })
            const outcome = yield* runSpec(run.input).pipe(Effect.provide(run.layer))
            expect(outcome).toMatchObject({ _tag: 'agent-error', reason: 'exit', exitCode: 1 })
            expect(run.git('branch', '--list', 'loopfab/spec/fixture')).toBe('')
            expect((yield* record).status).toBe('finished')
            expect((yield* record).reviews[1]).toMatchObject({
                reviewer: 'task-readiness',
                result: { _tag: 'incomplete', reason: 'agent' },
            })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('fails the stage when a reviewer VM cannot start and keeps the run resumable', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ files: draft }], {
                review: { reviewers, turns: [], unavailable: true },
            })
            const error = yield* Effect.flip(runSpec(run.input).pipe(Effect.provide(run.layer)))
            expect(error).toMatchObject({ _tag: 'StageFailure', phase: 'check', operation: 'create-review-vm' })
            expect((yield* record).status).toBe('running')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('pauses on reviewer quota and resumes the review without another planner turn', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ files: draft }], {
                review: { reviewers, turns: [clean, { fail: 'quota' }, clean] },
            })
            const paused = yield* runSpec(run.input).pipe(Effect.provide(run.layer))
            expect(paused._tag).toBe('quota')
            const saved = yield* record
            expect(saved).toMatchObject({ status: 'paused', reviewing: true, pending: Option.none() })
            expect(saved.reviews.map(({ reviewer }) => reviewer)).toEqual(['behavior'])
            expect(Option.isSome(saved.checkpoint)).toBe(true)

            const resumed = yield* runSpec(run.input).pipe(Effect.provide(run.layer))
            expect(resumed).toMatchObject({ _tag: 'published', branch: 'loopfab/spec/fixture' })
            expect(run.prompts).toHaveLength(1)
            expect(run.restored).toEqual([session])
            expect(resumed.checks).toHaveLength(1)
            expect(run.reviewed.map(({ prompt }) => prompt.split('\n', 1)[0])).toEqual([
                'Review behavior',
                'Review task readiness',
                'Review task readiness',
            ])
            expect(run.git('diff', '--name-only', run.base, 'loopfab/spec/fixture')).toBe(path)
            expect((yield* record).reviewing).toBe(false)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('reviews only valid trees and sends blockers to the same planner before re-review', (context) =>
        Effect.gen(function* () {
            const run = specFixture(
                context,
                [{ files: draft }, { files: revised }, { files: { [path]: '# Final\n' } }],
                {
                    checks: ['missing scenario', 'ok', 'ok'],
                    review: { reviewers, turns: [report(blocker), clean, clean, clean] },
                },
            )
            const outcome = yield* runSpec({ ...run.input, maxRepairs: 2 }).pipe(Effect.provide(run.layer))
            expect(outcome._tag).toBe('published')
            expect(run.prompts[1]).toContain('missing scenario')
            expect(run.prompts[2]).toContain(blocker.message)
            expect(run.restored).toEqual([])
            expect(run.reviewed.map(({ contents }) => contents)).toEqual([
                revised[path],
                revised[path],
                '# Final\n',
                '# Final\n',
            ])
            expect(run.reviewed[0]?.snapshot).not.toBe(run.reviewed[2]?.snapshot)
            expect(outcome.checks.map(({ problems }) => problems)).toEqual([[{ message: 'missing scenario' }], [], []])
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('asks for scope without exposing the answer or planner session to reviewers', (context) =>
        Effect.gen(function* () {
            const scopeQuestion = 'Should replay cover existing runs?'
            const answer = 'Cover only newly started runs.'
            const run = specFixture(context, [{ files: draft }, { files: revised }], {
                review: { reviewers, turns: [report({ ...blocker, scopeQuestion }), clean, clean, clean] },
            })
            const paused = yield* runSpec(run.input).pipe(Effect.provide(run.layer))
            expect(paused).toMatchObject({ _tag: 'questions', questions: [{ question: scopeQuestion }] })
            expect(run.git('branch', '--list', 'loopfab/spec/fixture')).toBe('')
            expect((yield* record).reviews).toEqual(paused.reviews)
            const resumed = yield* runSpec({ ...run.input, answers: Option.some(answer) }).pipe(
                Effect.provide(run.layer),
            )
            expect(resumed._tag).toBe('published')
            expect(run.prompts[1]).toContain(answer)
            expect(run.prompts[1]).toContain(blocker.message)
            expect(run.restored).toEqual([session])
            expect(run.reviewerRestores).toEqual([])
            expect(run.reviewed.every(({ prompt }) => !prompt.includes(answer))).toBe(true)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect.each([
        ['repair budget', { maxRepairs: 0 }, blocker, 'repairs-exhausted'],
        [
            'interview budget',
            { maxQuestionRounds: 0 },
            { ...blocker, scopeQuestion: 'What scope is allowed?' },
            'unanswerable-questions',
        ],
    ] as const)('returns unresolved findings at the %s limit', ([, limits, finding, reason], context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ files: draft }], {
                review: { reviewers, turns: [report(finding), clean] },
            })
            const outcome = yield* runSpec({ ...run.input, ...limits }).pipe(Effect.provide(run.layer))
            expect(outcome).toMatchObject({
                _tag: 'review-failed',
                reason,
                reviews: [{ result: { findings: [finding] } }, {}],
            })
            expect(blockingFindings(outcome)).toEqual([{ ...finding, sources: ['behavior#1'] }])
            expect(run.git('branch', '--list', 'loopfab/spec/fixture')).toBe('')
            const recorded = yield* record
            expect(Option.getOrThrow(recorded.outcome)).toMatchObject({ _tag: 'review-failed', reason })
            expect(blockingFindings(recorded)).toEqual([{ ...finding, sources: ['behavior#1'] }])
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})
