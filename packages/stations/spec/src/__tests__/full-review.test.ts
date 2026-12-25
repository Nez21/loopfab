import { describe, expect, it } from '@effect/vitest'
import { EventReporter, RunState } from '@loopfab/contracts'
import type { EventSource, RunEvent, SpecReviewStage } from '@loopfab/contracts'
import { makeRunStateFake } from '@loopfab/contracts/testing'
import { Effect, Option } from 'effect'

import { loadRun, runSpec } from '../index.ts'

import { specFixture } from './fixture.ts'

const stages = [
    { name: 'Initial Zoom Out', assignments: [{ id: 'initial', prompt: 'Initial', report: 'false-compromise' }] },
    {
        name: 'Comprehension',
        assignments: [{ id: 'comprehension', prompt: 'Comprehend', workspace: 'draft', report: 'comprehension' }],
    },
    {
        name: 'Critic',
        assignments: [
            { id: 'critic', prompt: 'Critique' },
            { id: 'structure', prompt: 'Structure' },
        ],
    },
    {
        name: 'Intermediate Zoom Out',
        assignments: [
            {
                id: 'intermediate',
                prompt: 'Intermediate',
                priorReports: ['initial', 'comprehension', 'critic', 'structure'],
            },
        ],
    },
    { name: 'Implementation Readiness', assignments: [{ id: 'readiness', prompt: 'Readiness' }] },
] as const satisfies readonly SpecReviewStage[]
const file = 'specs/fixture/spec.md'
const draft = { files: { [file]: '# Draft\n', 'private.txt': 'private' } }
const revised = { files: { [file]: '# Revised\n' } }
const assessment = { report: '{"findings":[],"falseCompromise":"No false compromise"}' }
const comprehension = { report: '{"findings":[],"proposed":"Replay a request","existingSystem":"No replay"}' }
const clean = { report: '{"findings":[]}' }
const pass = [assessment, comprehension, clean, clean, clean, clean]
const firstLines = (reviews: readonly { prompt: string }[]) => reviews.map(({ prompt }) => prompt.split('\n', 1)[0])
const record = loadRun('fixture').pipe(Effect.map(Option.getOrThrow))

const full = <Input extends object>(input: Input) => ({ ...input, finalReview: true })

describe('full Goldfish review', () => {
    it.effect('gives the agent mounts to the session, the orchestrator and every reviewer, not the check', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [draft], { review: { full: stages, turns: pass } })
            yield* runSpec({ ...full(run.input), agentMounts: [{ host: '/tmp', guest: '/skills' }] }).pipe(
                Effect.provide(run.layer),
            )
            const created = run.events.flatMap((event) => (event._tag === 'Created' ? [event.spec] : []))
            const holding = created.filter(({ mounts }) => mounts.some(({ guest }) => guest === '/skills'))

            expect(holding.map(({ label }) => label)).toEqual(
                expect.arrayContaining(['spec-agent', 'review-orchestrator', 'review-critic', 'review-readiness']),
            )
            expect(created.filter((spec) => !holding.includes(spec)).map(({ label }) => label)).toEqual(['spec-check'])
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('keeps Comprehension draft-only, and shares only the selected same-candidate reports', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [draft], { review: { full: stages, turns: pass } })
            const events: { source: EventSource; event: RunEvent }[] = []
            const outcome = yield* runSpec(full(run.input)).pipe(
                Effect.provide(run.layer),
                Effect.provideService(EventReporter, (source, event) =>
                    Effect.sync(() => void events.push({ source, event })),
                ),
            )
            expect(outcome._tag).toBe('published')
            const starts = events.filter(({ event }) => event.type === 'turn.started')
            const dispatch = [starts[1]?.source, starts[3]?.source]
            expect(dispatch[0]).toMatchObject({ vm: expect.any(String), turn: expect.any(String) })
            expect(dispatch[1]).toMatchObject({ vm: dispatch[0]?.vm, turn: expect.any(String) })
            expect(dispatch[0]?.turn).not.toBe(dispatch[1]?.turn)

            for (const source of dispatch) {
                expect(
                    events.filter(({ event, source: end }) => event.type === 'turn.ended' && end.turn === source?.turn),
                ).toEqual([{ source, event: { type: 'turn.ended', data: { outcome: 'succeeded', durationMs: 0 } } }])
            }

            expect(run.dispatchStages).toEqual([
                'initial',
                'comprehension',
                'critic,structure',
                'intermediate',
                'readiness',
            ])
            expect(firstLines(run.reviewed)).toEqual([
                'Initial',
                'Comprehend',
                'Critique',
                'Structure',
                'Intermediate',
                'Readiness',
            ])
            expect(run.reviewed[1]).toMatchObject({
                snapshot: '',
                hasBaseline: false,
                contents: '# Draft\n',
                writable: false,
            })
            expect(run.reviewed[1]?.prompt).not.toContain(run.input.workItem.body)
            expect(run.reviewed.filter(({ prior }) => prior !== undefined)).toHaveLength(1)
            expect(JSON.parse(run.reviewed[4]?.prior ?? '')).toEqual(outcome.reviews.slice(0, 4))
            expect(outcome.reviews.every(({ tree }) => tree === outcome.reviewCandidate)).toBe(true)
            expect(outcome.reviews[1]?.result).toMatchObject({
                proposed: 'Replay a request',
                existingSystem: 'No replay',
            })
            expect((yield* record).reviews[0]?.result).toMatchObject({ falseCompromise: 'No false compromise' })
            expect(run.git('diff', '--name-only', run.base, 'loopfab/spec/fixture')).toBe(file)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('rejects unsupported full review without creating a VM or run record', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [draft])
            const failure = yield* Effect.flip(runSpec(full(run.input)).pipe(Effect.provide(run.layer)))
            expect(failure).toMatchObject({ phase: 'input', operation: 'validate-review-plan' })
            expect(run.events).toEqual([])
            expect(yield* loadRun('fixture')).toEqual(Option.none())
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('does not review a structurally invalid draft', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [draft], {
                checks: ['missing scenario'],
                review: { full: stages, turns: pass },
            })
            const outcome = yield* runSpec({ ...full(run.input), maxRepairs: 0 }).pipe(Effect.provide(run.layer))
            expect(outcome._tag).toBe('check-failed')
            expect(run.reviewed).toEqual([])
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('stops at a report missing the required Comprehension fields', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [draft], {
                review: { full: stages, turns: [assessment, clean, clean, ...pass] },
            })
            const events: RunEvent[] = []
            const outcome = yield* runSpec(full(run.input)).pipe(
                Effect.provide(run.layer),
                Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
            )
            expect(outcome).toMatchObject({ _tag: 'review-failed', reason: 'incomplete-report' })
            expect(events.filter(({ data }) => 'name' in data && data.name === 'comprehension')).toEqual([
                { type: 'review.group.started', data: { name: 'comprehension' } },
                { type: 'review.group.ended', data: { name: 'comprehension', outcome: 'incomplete', durationMs: 0 } },
            ])
            expect(firstLines(run.reviewed)).toEqual(['Initial', 'Comprehend', 'Comprehend'])
            expect((yield* record).reviews[1]?.result._tag).toBe('incomplete')
            expect(run.git('branch', '--list', 'loopfab/spec/fixture')).toBe('')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect.each(['quota', 'sandbox'] as const)(
        'keeps completed assignments after %s mid-stage',
        (failure, context) =>
            Effect.gen(function* () {
                const run = specFixture(context, [draft], {
                    review:
                        failure === 'quota'
                            ? { full: stages, turns: [...pass.slice(0, 3), { fail: 'quota' }, ...pass.slice(3)] }
                            : { full: stages, turns: pass, unavailable: 4 },
                })
                const start = runSpec(full(run.input)).pipe(Effect.provide(run.layer))

                if (failure === 'quota') {
                    expect((yield* start)._tag).toBe('quota')
                } else {
                    expect(yield* Effect.flip(start)).toMatchObject({ phase: 'check', operation: 'create-review-vm' })
                }

                const saved = yield* record
                expect(saved.finalReview).toBe(true)
                expect(saved.reviews.map(({ reviewer }) => reviewer)).toEqual(['initial', 'comprehension', 'critic'])
                const resumed = yield* runSpec(run.input).pipe(Effect.provide(run.layer))
                expect(resumed).toMatchObject({
                    _tag: 'published',
                    finalReview: true,
                    reviewCandidate: saved.reviewCandidate,
                })
                expect(run.prompts).toHaveLength(1)
                expect(resumed.checks).toHaveLength(1)
                expect(firstLines(run.reviewed).slice(3)).toEqual(
                    failure === 'quota'
                        ? ['Structure', 'Structure', 'Intermediate', 'Readiness']
                        : ['Structure', 'Intermediate', 'Readiness'],
                )
            }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('resolves the completed pass through the scope interview and reviews the changed draft anew', (context) =>
        Effect.gen(function* () {
            const scopeQuestion = 'Include existing requests?'
            const major = {
                severity: 'major',
                location: file,
                message: 'Define which requests are eligible',
                scopeQuestion,
            }
            const run = specFixture(context, [draft, revised], {
                review: {
                    full: stages,
                    turns: [
                        ...pass.slice(0, 2),
                        { report: JSON.stringify({ findings: [major] }) },
                        ...pass.slice(3),
                        ...pass,
                    ],
                },
            })
            const paused = yield* runSpec(full(run.input)).pipe(Effect.provide(run.layer))
            expect(paused).toMatchObject({ _tag: 'questions', questions: [{ question: scopeQuestion }] })
            expect(paused.reviews).toHaveLength(6)
            expect(run.git('branch', '--list', 'loopfab/spec/fixture')).toBe('')
            const resumed = yield* runSpec({ ...run.input, answers: Option.some('Only new requests') }).pipe(
                Effect.provide(run.layer),
            )
            expect(resumed._tag).toBe('published')
            expect(resumed.reviewCandidate).not.toBe(paused.reviewCandidate)
            expect(resumed.checks).toHaveLength(2)
            expect(run.prompts[1]).toContain(major.message)
            expect(run.prompts[1]).toContain('Only new requests')
            expect(JSON.parse(run.reviewed[10]?.prior ?? '')).toEqual(resumed.reviews.slice(6, 10))
            expect(run.git('show', `loopfab/spec/fixture:${file}`)).toBe('# Revised')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('keeps historical review progress inspectable but refuses a legacy resume without mutation', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [draft], {
                review: {
                    reviewers: [
                        { id: 'behavior', prompt: 'Behavior' },
                        { id: 'task-readiness', prompt: 'Readiness' },
                    ],
                    turns: [clean, { fail: 'quota' }, clean],
                },
            })
            expect((yield* runSpec(run.input).pipe(Effect.provide(run.layer)))._tag).toBe('quota')
            const state = yield* RunState
            const saved = Option.getOrThrow(yield* state.load('fixture'))
            const files = new Map(saved.files)
            const progress = JSON.parse(Buffer.from(files.get('progress.json') ?? []).toString('utf8')) as Record<
                string,
                unknown
            >

            for (const field of ['workflow', 'finalReview', 'reviewCandidate', 'reviewStages']) {
                delete progress[field]
            }

            files.set('progress.json', Buffer.from(JSON.stringify(progress)))
            const legacy = yield* state.save('fixture', { ...saved, files }, Option.some(saved.revision))
            const inspected = yield* record
            expect(inspected.reviews.map(({ reviewer }) => reviewer)).toEqual(['behavior'])
            const events = run.events.length
            const failure = yield* Effect.flip(runSpec(run.input).pipe(Effect.provide(run.layer)))
            expect(failure).toMatchObject({ phase: 'input', operation: 'resume-run' })
            expect((yield* record).revision).toBe(legacy)
            expect(run.events).toHaveLength(events)
            expect(run.prompts).toHaveLength(1)
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})
