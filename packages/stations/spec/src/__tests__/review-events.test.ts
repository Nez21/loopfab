import { expect, it } from '@effect/vitest'
import { EventReporter } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
import { makeRunStateFake } from '@loopfab/contracts/testing'
import { Effect, Option } from 'effect'

import { runSpec } from '../index.ts'

import { specFixture } from './fixture.ts'

const file = 'specs/fixture/spec.md'
const draft = { files: { [file]: '# Draft\n' } }
const hypothesis = 'Only retry new requests; old requests must remain unchanged.'
const brief = '# Agreed direction\n\nOld requests stay unchanged. Only new requests retry.'
const readiness = { planning: JSON.stringify({ _tag: 'readiness', hypothesis }) }
const alignment = { planning: JSON.stringify({ _tag: 'alignment', brief }) }
const clean = { report: '{"findings":[]}' }
const reviewers = ['design', 'fit', 'zoom', 'reader', 'readiness', 'structure', 'alternatives'].map((id) => ({
    id,
    prompt: `Brainstorm as ${id}`,
}))
const brainstorm = { prompt: 'Synthesize the upstream brief', reviewers }

it.effect('correlates parallel review groups with independent VM turns', (context) =>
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
        const events: { source: EventSource; event: RunEvent }[] = []
        const next = (answer?: string) =>
            runSpec({ ...run.input, maxQuestionRounds: 4, answers: Option.fromNullishOr(answer) }).pipe(
                Effect.provide(run.layer),
                Effect.provideService(EventReporter, (source, event) =>
                    Effect.sync(() => void events.push({ source, event })),
                ),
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
        const starts = events.filter(({ event }) => event.type === 'review.group.started')
        const ends = events.filter(({ event }) => event.type === 'review.group.ended')
        expect(starts.map(({ event }) => event.data)).toEqual(
            expect.arrayContaining(reviewers.map(({ id }) => ({ name: id }))),
        )
        expect(starts).toHaveLength(reviewers.length)
        expect(ends).toHaveLength(reviewers.length)
        expect(ends.map(({ event }) => event.data)).toEqual(
            expect.arrayContaining(reviewers.map(({ id }) => ({ name: id, outcome: 'complete' }))),
        )
        expect(events.indexOf(starts[1]!)).toBeLessThan(events.indexOf(ends[0]!))
        const turns = events.filter(({ event }) => event.type === 'turn.started')
        const turnEnds = events.filter(({ event }) => event.type === 'turn.ended')
        expect(turnEnds.map(({ source }) => source)).toEqual(expect.arrayContaining(turns.map(({ source }) => source)))
        expect(turnEnds).toHaveLength(turns.length)
        expect(turns.every(({ source }) => typeof source.vm === 'string' && typeof source.turn === 'string')).toBe(true)
        expect(new Set(turns.map(({ source }) => source.vm)).size).toBe(turns.length)
    }).pipe(Effect.provide(makeRunStateFake())),
)
