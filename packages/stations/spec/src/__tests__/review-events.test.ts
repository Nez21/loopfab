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
const clean = { report: '{"findings":[]}', emitTranscript: true }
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
        const events: { source: EventSource; event: RunEvent; fiberId: number }[] = []
        const next = (answer?: string) =>
            runSpec({ ...run.input, maxQuestionRounds: 4, answers: Option.fromNullishOr(answer) }).pipe(
                Effect.provide(run.layer),
                Effect.provideService(EventReporter, (source, event) =>
                    Effect.withFiber((fiber) =>
                        Effect.sync(() => void events.push({ source, event, fiberId: fiber.id })),
                    ),
                ),
            )

        expect(yield* next()).toMatchObject({ _tag: 'questions', planning: { phase: 'readiness' } })
        expect(yield* next('not yet; clarify eligibility')).toMatchObject({
            _tag: 'questions',
            questions: [{ context: refined }],
        })
        expect(run.reviewed).toEqual([])
        const brainstormingStart = events.length
        expect(yield* next('1. Approve this hypothesis for Goldfish brainstorming?\nAnswer: yes')).toMatchObject({
            _tag: 'questions',
            planning: { phase: 'alignment', brief },
        })
        const brainstorming = events.slice(brainstormingStart)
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
            expect.arrayContaining(reviewers.map(({ id }) => ({ name: id, outcome: 'complete', durationMs: 0 }))),
        )
        expect(events.indexOf(starts[1]!)).toBeLessThan(events.indexOf(ends[0]!))
        const messages = brainstorming.filter(
            (entry): entry is typeof entry & { event: Extract<RunEvent, { type: 'agent.message' }> } =>
                entry.event.type === 'agent.message',
        )
        expect(messages).toHaveLength(7)
        expect(messages.map(({ event }) => event.data.text)).toEqual(
            expect.arrayContaining(reviewers.map(({ prompt }) => prompt)),
        )
        const reviewerFibers = new Set(messages.map(({ fiberId }) => fiberId))
        expect(reviewerFibers.size).toBe(7)
        const turns = brainstorming.filter(
            ({ event, fiberId }) => event.type === 'turn.started' && reviewerFibers.has(fiberId),
        )
        const turnEnds = brainstorming.filter(
            ({ event, fiberId }) => event.type === 'turn.ended' && reviewerFibers.has(fiberId),
        )
        expect(turns).toHaveLength(7)
        expect(turnEnds).toHaveLength(7)
        expect(new Set(turns.map(({ source }) => source.vm)).size).toBe(7)
        expect(new Set(turns.map(({ source }) => source.turn)).size).toBe(7)

        for (const message of messages) {
            const start = turns.find(({ fiberId }) => fiberId === message.fiberId)
            const reviewer = reviewers.find(({ prompt }) => prompt === message.event.data.text)!
            expect(start?.source).toMatchObject({
                vm: expect.any(String),
                turn: expect.any(String),
                reviewer: reviewer.id,
                group: reviewer.id,
                turnLabel: 'review-' + reviewer.id,
            })
            expect(message.source).toEqual(start?.source)
            const matched = turnEnds.filter(({ source }) => source.turn === start?.source.turn)
            expect(matched).toHaveLength(1)
            expect(matched[0]?.source).toEqual(start?.source)
            expect(brainstorming.indexOf(start!)).toBeLessThan(brainstorming.indexOf(message))
            expect(brainstorming.indexOf(message)).toBeLessThan(brainstorming.indexOf(matched[0]!))
        }
    }).pipe(Effect.provide(makeRunStateFake())),
)
