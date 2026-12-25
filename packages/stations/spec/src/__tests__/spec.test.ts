import { describe, expect, it } from '@effect/vitest'
import { EventReporter, Spec, SpecError } from '@loopfab/contracts'
import type { RunEvent } from '@loopfab/contracts'
import { makeRunStateFake, makeSpecFake } from '@loopfab/contracts/testing'
import { Effect, Layer, Option } from 'effect'

import { loadRun, runSpec } from '../index.ts'

import { asked, session, specFixture } from './fixture.ts'

const DRAFT = { 'specs/fixture/spec.md': '# Fixture\n' }

const recorded = Effect.fn(function* () {
    return Option.getOrThrow(yield* loadRun('fixture'))
})

const created = (events: readonly { readonly _tag: string }[]) => events.filter((event) => event._tag === 'Created')

describe('spec drafting', () => {
    it.effect('publishes only the draft directory', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ files: { ...DRAFT, 'other.txt': 'dropped\n' } }])
            const outcome = yield* runSpec(run.input).pipe(Effect.provide(run.layer))

            expect(outcome).toMatchObject({ _tag: 'published', branch: 'loopfab/spec/fixture' })
            expect(run.git('diff', '--name-only', run.base, 'loopfab/spec/fixture')).toBe('specs/fixture/spec.md')
            expect(run.git('rev-parse', 'loopfab/spec/fixture^')).toBe(run.base)
            expect(run.prompts[0]).toContain('Draft specs/fixture')
            expect(run.prompts[0]).toContain('You can ask 2 more rounds of questions')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect.each([
        ['nothing', {}],
        ['only files outside the draft', { files: { 'other.txt': 'changed\n' } }],
    ] as const)('ends with no-changes when the agent writes %s', ([, turn], context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [turn])
            const outcome = yield* runSpec(run.input).pipe(Effect.provide(run.layer))

            expect(outcome._tag).toBe('no-changes')
            expect((yield* recorded()).status).toBe('finished')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('rejects a symlink in the draft', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [
                { files: DRAFT, symlinks: { 'specs/fixture/link.md': '../../base.txt' } },
            ])
            const outcome = yield* runSpec(run.input).pipe(Effect.provide(run.layer))

            expect(outcome._tag).toBe('invalid-candidate')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('repairs the draft from the listed problems', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ files: DRAFT }, { files: { 'specs/fixture/spec.md': '# Fixed\n' } }], {
                checks: [
                    { stdout: 'missing scenario,bad header', exitCode: 1 },
                    { stdout: 'ok', exitCode: 2 },
                ],
            })
            const events: RunEvent[] = []
            const outcome = yield* runSpec(run.input).pipe(
                Effect.provide(run.layer),
                Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
            )

            expect(events.filter(({ type }) => type === 'check.ended')).toEqual([
                { type: 'check.ended', data: { name: 'spec-check', outcome: 'failed', exitCode: 1, durationMs: 0 } },
                { type: 'check.ended', data: { name: 'spec-check', outcome: 'succeeded', exitCode: 2, durationMs: 0 } },
            ])
            expect(outcome).toMatchObject({ _tag: 'published' })
            expect(outcome.checks.map((check) => check.problems)).toEqual([
                [{ message: 'missing scenario' }, { message: 'bad header' }],
                [],
            ])
            expect(run.prompts[1]).toContain('Fix specs/fixture:\n- missing scenario\n- bad header')
            expect(created(run.events)).toHaveLength(3)
            expect(run.git('show', 'loopfab/spec/fixture:specs/fixture/spec.md')).toBe('# Fixed')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('ends with check-failed when problems remain', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ files: DRAFT }, { files: DRAFT }], {
                checks: ['still bad', 'still bad'],
            })
            const outcome = yield* runSpec(run.input).pipe(Effect.provide(run.layer))

            expect(outcome).toMatchObject({ _tag: 'check-failed', problems: [{ message: 'still bad' }] })
            expect(run.git('branch', '--list', 'loopfab/*')).toBe('')
            const record = yield* recorded()
            expect(record.status).toBe('finished')
            expect(Option.getOrThrow(record.outcome)).toMatchObject({ _tag: 'check-failed' })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('reports a timed-out check as a problem', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ files: DRAFT }], { checks: ['timeout'] })
            const outcome = yield* runSpec({ ...run.input, maxRepairs: 0 }).pipe(Effect.provide(run.layer))

            expect(outcome).toMatchObject({
                _tag: 'check-failed',
                problems: [{ message: 'the check timed out after 1000 ms' }],
            })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('fails in phase check when the framework cannot read the check output', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ files: DRAFT }], { checks: ['unreadable'] })
            const failing = makeSpecFake(() => Effect.fail(new SpecError({ detail: 'no separator' })))
            const error = yield* Effect.flip(
                runSpec(run.input).pipe(Effect.provide(failing), Effect.provide(run.layer)),
            )

            expect(error).toMatchObject({ phase: 'check', operation: 'read-problems', detail: 'no separator' })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect.each([
        ['validate-repairs', { maxRepairs: -1 }],
        ['validate-question-rounds', { maxQuestionRounds: 1.5 }],
        ['validate-answers', { answers: Option.some('  ') }],
        ['validate-check', { checkTimeoutMs: 0 }],
    ] as const)('rejects invalid input with %s', ([operation, change], context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [])
            const error = yield* Effect.flip(runSpec({ ...run.input, ...change }).pipe(Effect.provide(run.layer)))

            expect(error).toMatchObject({ phase: 'input', operation })
            expect(run.events).toEqual([])
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})

describe('spec interview', () => {
    it.effect('pauses with the questions the agent asks', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ questions: asked('Which API?', 'Which name?') }])
            const outcome = yield* runSpec(run.input).pipe(Effect.provide(run.layer))

            expect(outcome).toMatchObject({
                _tag: 'questions',
                questions: [{ question: 'Which API?' }, { question: 'Which name?' }],
                checks: [],
            })
            const record = yield* recorded()
            expect(record.status).toBe('paused')
            expect(Option.isNone(record.checkpoint)).toBe(true)
            expect(Option.isSome(record.session)).toBe(true)
            expect(Option.getOrThrow(record.interview.pending)).toHaveLength(2)
            expect(Option.isNone(record.pending)).toBe(true)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('returns pending questions without a VM when no answers are given', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ questions: asked('Which API?') }])
            yield* runSpec(run.input).pipe(Effect.provide(run.layer))
            const before = run.events.length
            const outcome = yield* runSpec(run.input).pipe(Effect.provide(run.layer))

            expect(outcome).toMatchObject({ _tag: 'questions', questions: [{ question: 'Which API?' }] })
            expect(run.events).toHaveLength(before)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('resumes the session with the answers and records the round', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ files: DRAFT, questions: asked('Which API?') }, { files: DRAFT }])
            yield* runSpec(run.input).pipe(Effect.provide(run.layer))
            const checkpoint = Option.getOrThrow((yield* recorded()).checkpoint)
            const outcome = yield* runSpec({ ...run.input, answers: Option.some('Use REST.') }).pipe(
                Effect.provide(run.layer),
            )

            expect(outcome).toMatchObject({ _tag: 'published' })
            expect(run.restored).toEqual([session])
            expect(run.prompts[1]).toContain('1. Which API?\n\nAnswers:\nUse REST.')
            expect(run.prompts[1]).toContain('You can ask 1 more round of questions')
            expect(run.git('cat-file', '-t', checkpoint)).toBe('commit')
            expect(
                run.events.some((event) => event._tag === 'Exec' && event.command.args?.includes('read-tree') === true),
            ).toBe(true)
            expect((yield* recorded()).interview).toEqual({
                rounds: [{ questions: [{ question: 'Which API?' }], answers: 'Use REST.' }],
                pending: Option.none(),
            })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('refuses answers when no questions are pending', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [])
            const error = yield* Effect.flip(
                runSpec({ ...run.input, answers: Option.some('Use REST.') }).pipe(Effect.provide(run.layer)),
            )

            expect(error).toMatchObject({ phase: 'input', operation: 'answer-questions' })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('asks once for a corrected questions file', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ questions: '{"questions":[]}' }, { questions: asked('Which API?') }])
            const outcome = yield* runSpec(run.input).pipe(Effect.provide(run.layer))

            expect(outcome).toMatchObject({ _tag: 'questions', questions: [{ question: 'Which API?' }] })
            expect(run.prompts[1]).toContain('/tmp/loopfab-questions.json is not valid')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('ends with a protocol error when the corrected file is still malformed', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ questions: 'not json' }, { questions: asked('') }])
            const outcome = yield* runSpec(run.input).pipe(Effect.provide(run.layer))

            expect(outcome).toMatchObject({ _tag: 'agent-error', reason: 'protocol' })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('ignores questions when no rounds remain', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ files: DRAFT, questions: asked('Which API?') }])
            const outcome = yield* runSpec({ ...run.input, maxQuestionRounds: 0 }).pipe(Effect.provide(run.layer))

            expect(outcome).toMatchObject({ _tag: 'published' })
            expect(run.prompts[0]).toContain('You cannot ask the user any more questions')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('pauses on quota and resumes the pending prompt', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ fail: 'quota' }, { files: DRAFT }])
            const paused = yield* runSpec(run.input).pipe(Effect.provide(run.layer))
            expect(paused._tag).toBe('quota')
            expect((yield* recorded()).status).toBe('paused')

            const outcome = yield* runSpec(run.input).pipe(Effect.provide(run.layer))

            expect(outcome).toMatchObject({ _tag: 'published' })
            expect(run.prompts[1]).toBe(run.prompts[0])
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('refuses to resume a finished run', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ files: DRAFT }])
            yield* runSpec(run.input).pipe(Effect.provide(run.layer))
            const error = yield* Effect.flip(runSpec(run.input).pipe(Effect.provide(run.layer)))

            expect(error).toMatchObject({ phase: 'input', operation: 'resume-run' })
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})

describe('spec revision', () => {
    const FEEDBACK = 'The check `pnpm test` exited with code 1.'

    const revising = (context: Parameters<typeof specFixture>[0], turns: Parameters<typeof specFixture>[1]) => {
        const run = specFixture(context, turns, { baseFiles: DRAFT })
        run.git('branch', 'loopfab/spec/fixture')

        return { ...run, input: { ...run.input, feedback: Option.some(FEEDBACK) } }
    }

    it.effect('revises the draft and moves the spec branch from the base', (context) =>
        Effect.gen(function* () {
            const run = revising(context, [{ files: { 'specs/fixture/spec.md': '# Revised\n' } }])
            const outcome = yield* runSpec(run.input).pipe(Effect.provide(run.layer))

            expect(outcome).toMatchObject({ _tag: 'published', branch: 'loopfab/spec/fixture' })
            expect(run.prompts[0]).toContain(`Revise specs/fixture:\n${FEEDBACK}`)
            expect(run.git('rev-parse', 'loopfab/spec/fixture^')).toBe(run.base)
            expect(run.git('show', 'loopfab/spec/fixture:specs/fixture/spec.md')).toBe('# Revised')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('ends with no-changes when the agent leaves the draft as it is', (context) =>
        Effect.gen(function* () {
            const run = revising(context, [{ files: { 'other.txt': 'changed\n' } }])
            const outcome = yield* runSpec(run.input).pipe(Effect.provide(run.layer))

            expect(outcome._tag).toBe('no-changes')
            expect(run.git('rev-parse', 'loopfab/spec/fixture')).toBe(run.base)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('ends with branch-conflict when the spec branch moved', (context) =>
        Effect.gen(function* () {
            const run = revising(context, [{ files: { 'specs/fixture/spec.md': '# Revised\n' } }])
            const moved = run.git('commit-tree', run.base + '^{tree}', '-p', run.base, '-m', 'moved')
            run.git('update-ref', 'refs/heads/loopfab/spec/fixture', moved)
            const outcome = yield* runSpec(run.input).pipe(Effect.provide(run.layer))

            expect(outcome._tag).toBe('branch-conflict')
            expect(run.git('rev-parse', 'loopfab/spec/fixture')).toBe(moved)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('refuses a base without the draft before any VM starts', (context) =>
        Effect.gen(function* () {
            const run = specFixture(context, [{ files: DRAFT }])
            const failure = yield* Effect.flip(
                runSpec({ ...run.input, feedback: Option.some(FEEDBACK) }).pipe(Effect.provide(run.layer)),
            )

            expect(failure).toMatchObject({ phase: 'input', operation: 'validate-revision' })
            expect(failure.detail).toContain('specs/fixture is not in the base')
            expect(created(run.events)).toHaveLength(0)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect.each([
        ['empty', ' \n'],
        ['oversized', 'x'.repeat(64 * 1024 + 1)],
    ])('refuses %s feedback', ([, feedback], context) =>
        Effect.gen(function* () {
            const run = revising(context, [])
            const failure = yield* Effect.flip(
                runSpec({ ...run.input, feedback: Option.some(feedback) }).pipe(Effect.provide(run.layer)),
            )

            expect(failure).toMatchObject({ phase: 'input', operation: 'validate-feedback' })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('refuses a revision outside the draft directory', (context) =>
        Effect.gen(function* () {
            const run = revising(context, [])
            const failure = yield* Effect.flip(
                runSpec(run.input).pipe(
                    Effect.provide(
                        Layer.merge(
                            run.layer,
                            Layer.effect(
                                Spec,
                                Effect.map(Spec, (spec) => ({
                                    ...spec,
                                    revise: (item, text) => ({ ...spec.revise(item, text), directory: 'elsewhere' }),
                                })),
                            ).pipe(Layer.provide(makeSpecFake())),
                        ),
                    ),
                ),
            )

            expect(failure).toMatchObject({ phase: 'input', operation: 'validate-revision' })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('resumes only with the same feedback', (context) =>
        Effect.gen(function* () {
            const run = revising(context, [{ fail: 'quota' }, { files: { 'specs/fixture/spec.md': '# Revised\n' } }])
            expect((yield* runSpec(run.input).pipe(Effect.provide(run.layer)))._tag).toBe('quota')
            const paused = yield* recorded()

            for (const feedback of [Option.some('Another failure.'), Option.none<string>()]) {
                const failure = yield* Effect.flip(runSpec({ ...run.input, feedback }).pipe(Effect.provide(run.layer)))

                expect(failure).toMatchObject({ phase: 'input', operation: 'resume-run' })
            }

            expect((yield* recorded()).revision).toBe(paused.revision)
            expect((yield* runSpec(run.input).pipe(Effect.provide(run.layer)))._tag).toBe('published')
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})
