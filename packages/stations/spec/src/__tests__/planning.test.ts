import { describe, expect, it } from '@effect/vitest'
import { makeRunStateFake } from '@loopfab/contracts/testing'
import { Effect, Option } from 'effect'

import { loadRun, runSpec } from '../index.ts'

import { specFixture } from './fixture.ts'

const file = 'specs/fixture/spec.md'
const draft = { files: { [file]: '# Draft\n' } }
const hypothesis = 'Only retry new requests; old requests must remain unchanged.'
const brief = '# Agreed direction\n\nOld requests stay unchanged. Only new requests retry.'
const readiness = { planning: JSON.stringify({ _tag: 'readiness', hypothesis }) }
const alignment = { planning: JSON.stringify({ _tag: 'alignment', brief }) }
const settled = { planning: '{"_tag":"settled"}', ...draft }
const clean = { report: '{"findings":[]}' }
const reviewers = ['design', 'fit', 'zoom', 'reader', 'readiness', 'structure', 'alternatives'].map((id) => ({
    id,
    prompt: `Brainstorm as ${id}`,
}))
const brainstorm = { prompt: 'Synthesize the upstream brief', reviewers }

describe('EGM planning', () => {
    it.effect('publishes a settled draft with no reviewer VM', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [settled], { brainstorm })
            const result = yield* runSpec(run.input).pipe(Effect.provide(run.layer))
            expect(result._tag).toBe('published')
            expect(run.reviewed).toEqual([])
            expect(run.dispatchStages).toEqual([])
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('drafts directly when clarification settles the issue before readiness', (context) =>
        Effect.gen(function* () {
            const clarification = {
                questions: JSON.stringify({ questions: [{ question: 'Which requests should retry?' }] }),
            }
            const run = specFixture(context, [clarification, settled], { brainstorm })
            const execute = (answers: Option.Option<string>) =>
                runSpec({ ...run.input, answers }).pipe(Effect.provide(run.layer))
            expect(yield* execute(Option.none())).toMatchObject({ _tag: 'questions', planning: { phase: 'exploring' } })
            expect(yield* execute(Option.some('Only new requests'))).toMatchObject({ _tag: 'published' })
            expect(run.reviewed).toEqual([])
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('does not allow a declined readiness request to bypass brainstorming', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [readiness, settled], { brainstorm })
            const execute = (answers: Option.Option<string>) =>
                runSpec({ ...run.input, answers }).pipe(Effect.provide(run.layer))
            expect((yield* execute(Option.none()))._tag).toBe('questions')
            expect((yield* execute(Option.some('no')))._tag).toBe('planning-failed')
            expect(run.reviewed).toEqual([])
            expect(run.git('branch', '--list', 'loopfab/spec/fixture')).toBe('')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('requires readiness, reviews the hypothesis in fresh VMs, then requires alignment', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [readiness, alignment, draft], {
                brainstorm,
                review: { turns: reviewers.map(() => clean) },
            })
            const next = (answers = Option.none<string>()) =>
                runSpec({ ...run.input, answers }).pipe(Effect.provide(run.layer))

            expect(yield* next()).toMatchObject({
                _tag: 'questions',
                planning: { phase: 'readiness' },
                questions: [{ context: hypothesis }],
            })
            expect(run.reviewed).toEqual([])
            expect(yield* next(Option.some('yes'))).toMatchObject({
                _tag: 'questions',
                planning: { phase: 'alignment', brief },
                checks: [],
            })
            expect(run.reviewed).toHaveLength(7)
            expect(run.reviewed.every(({ prompt, writable }) => prompt.includes(hypothesis) && !writable)).toBe(true)
            expect(run.reviewerRestores).toEqual([])
            expect(yield* next()).toMatchObject({ _tag: 'questions', planning: { phase: 'alignment' } })
            expect(yield* next(Option.some('yes'))).toMatchObject({
                _tag: 'published',
                planning: { phase: 'aligned', brief },
            })
            expect(run.git('diff', '--name-only', run.base, 'loopfab/spec/fixture')).toBe(file)
            expect(run.reviewed).toHaveLength(7)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('refines rejected hypotheses and briefs without treating feedback as approval', (context) =>
        Effect.gen(function* () {
            const refined = 'Only retry eligible new requests; old requests stay unchanged.'
            const refinedBrief = `${brief}\n\nSuccess: ineligible requests are not retried.`
            const run = specFixture(
                context,
                [
                    readiness,
                    { planning: JSON.stringify({ _tag: 'readiness', hypothesis: refined }) },
                    alignment,
                    { planning: JSON.stringify({ _tag: 'alignment', brief: refinedBrief }) },
                    draft,
                ],
                { brainstorm, review: { turns: reviewers.map(() => clean) } },
            )
            const next = (answer?: string) =>
                runSpec({ ...run.input, maxQuestionRounds: 4, answers: Option.fromNullishOr(answer) }).pipe(
                    Effect.provide(run.layer),
                )

            expect(yield* next()).toMatchObject({ _tag: 'questions', planning: { phase: 'readiness' } })
            expect(yield* next('not yet; clarify eligibility')).toMatchObject({
                _tag: 'questions',
                questions: [{ context: refined }],
            })
            expect(run.reviewed).toEqual([])
            expect(yield* next('1. Approve this hypothesis for Goldfish brainstorming?\nAnswer: yes')).toMatchObject({
                _tag: 'questions',
                planning: { phase: 'alignment', brief },
            })
            expect(yield* next('no; state success for ineligible requests')).toMatchObject({
                _tag: 'questions',
                planning: { phase: 'alignment', brief: refinedBrief },
                checks: [],
            })
            expect(run.git('branch', '--list', 'loopfab/spec/fixture')).toBe('')
            expect(yield* next('yes')).toMatchObject({
                _tag: 'published',
                planning: { phase: 'aligned', brief: refinedBrief },
            })
            expect(run.reviewed).toHaveLength(7)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('fails closed when a required Goldfish has no report', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [readiness, alignment, draft], {
                brainstorm,
                review: { turns: [clean, {}, ...reviewers.slice(2).map(() => clean)] },
            })
            const execute = (answers: Option.Option<string>) =>
                runSpec({ ...run.input, answers }).pipe(Effect.provide(run.layer))
            expect((yield* execute(Option.none()))._tag).toBe('questions')
            expect((yield* execute(Option.some('yes')))._tag).toBe('planning-failed')
            expect(run.prompts).toHaveLength(1)
            expect(run.git('branch', '--list', 'loopfab/spec/fixture')).toBe('')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('does not substitute an exhausted alignment round for approval', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [readiness, alignment, draft], {
                brainstorm,
                review: { turns: reviewers.map(() => clean) },
            })
            const input = { ...run.input, maxQuestionRounds: 1 }
            const start = yield* runSpec(input).pipe(Effect.provide(run.layer))
            expect(start._tag).toBe('questions')
            const end = yield* runSpec({ ...input, answers: Option.some('yes') }).pipe(Effect.provide(run.layer))
            expect(end).toMatchObject({ _tag: 'planning-failed', checks: [] })
            expect(Option.getOrThrow(yield* loadRun('fixture')).status).toBe('finished')
            expect(run.git('branch', '--list', 'loopfab/spec/fixture')).toBe('')
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})
