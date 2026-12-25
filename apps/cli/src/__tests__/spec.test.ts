import { describe, expect, it } from '@effect/vitest'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import type { SpecInput, SpecOutcome } from '@loopfab/spec'
import { Effect, Option } from 'effect'

import type { Ask } from '../ask.ts'
import type { SpecRequest } from '../request.ts'
import { interviewSpec } from '../spec.ts'
import type { SpecStation } from '../spec.ts'
import { describeSpecOutcome, exitCode, findingLines } from '../summary.ts'

import { repositoryFixture } from './fixture.ts'

const sandbox = makeSandboxFake().layer

const question = { question: 'Which widget?', options: ['left', 'right'] }

const outcomeOf = (input: SpecInput, disposition: object): SpecOutcome =>
    ({
        id: input.workItem.id,
        base: input.base,
        checks: [],
        reviews: [],
        finalReview: input.finalReview ?? false,
        reviewCandidate: undefined,
        reviewStages: [],
        ...disposition,
    }) as unknown as SpecOutcome

const published = { _tag: 'published', branch: 'loopfab/spec/fix-widget', commit: 'c'.repeat(40) }

function stationFake(respond: (input: SpecInput, call: number) => object) {
    const inputs: SpecInput[] = []

    const station: SpecStation = (input) => {
        inputs.push(input)

        return Effect.succeed(outcomeOf(input, respond(input, inputs.length)))
    }

    return { station, inputs }
}

function specFixture(context: Parameters<typeof repositoryFixture>[0]) {
    const fixture = repositoryFixture(context)
    const { check: _check, maxRepairs: _maxRepairs, ...agent } = fixture.request
    const request: SpecRequest = {
        ...agent,
        checkTimeoutSeconds: Option.some(300),
        maxRepairs: Option.some(2),
        maxQuestionRounds: Option.some(3),
        answers: Option.none(),
    }

    return { ...fixture, request }
}

describe('interviewSpec', () => {
    it.effect('refuses a new run without an OpenSpec project before the station', (context) =>
        Effect.gen(function* () {
            const { git, request } = specFixture(context)
            git('rm', '--quiet', '-r', 'openspec')
            git('commit', '-m', 'remove openspec')
            const { station, inputs } = stationFake(() => published)

            const error = yield* interviewSpec(request, station, Option.none<Ask>()).pipe(Effect.flip)

            expect(error).toMatchObject({ _tag: 'Refused', reason: expect.stringContaining('openspec init') })
            expect(inputs).toEqual([])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('drafts a spec from HEAD and reports the published branch', (context) =>
        Effect.gen(function* () {
            const { request, base } = specFixture(context)
            const { station, inputs } = stationFake(() => published)

            const ran = yield* interviewSpec(request, station, Option.none<Ask>())

            expect(ran).toMatchObject({ id: 'fix-widget', resumed: false })
            expect(ran.result._tag === 'finished' && describeSpecOutcome(ran.result.outcome)).toBe(
                `published loopfab/spec/fix-widget at ${'c'.repeat(40)}`,
            )
            expect(exitCode(ran.result)).toBe(0)
            expect(inputs).toHaveLength(1)
            expect(inputs[0]).toMatchObject({
                base,
                message: 'loopfab spec: fix-widget',
                checkTimeoutMs: 300_000,
                maxRepairs: 2,
                maxQuestionRounds: 3,
                answers: Option.none(),
                workItem: { id: 'fix-widget' },
            })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('returns pending questions with exit code 5 when nobody can answer', (context) =>
        Effect.gen(function* () {
            const { request } = specFixture(context)
            const { station, inputs } = stationFake(() => ({ _tag: 'questions', questions: [question] }))

            const ran = yield* interviewSpec(request, station, Option.none<Ask>())

            expect(exitCode(ran.result)).toBe(5)
            expect(ran.result._tag === 'finished' && describeSpecOutcome(ran.result.outcome)).toBe(
                'questions: 1 pending',
            )
            expect(inputs).toHaveLength(1)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('passes answers from a file to the station', (context) =>
        Effect.gen(function* () {
            const { request } = specFixture(context)
            const { station, inputs } = stationFake(() => published)

            yield* interviewSpec({ ...request, answers: Option.some('1. left') }, station, Option.none<Ask>())

            expect(inputs[0]?.answers).toEqual(Option.some('1. left'))
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('asks in the terminal and continues with the answers', (context) =>
        Effect.gen(function* () {
            const { request } = specFixture(context)
            const { station, inputs } = stationFake((input) =>
                Option.isNone(input.answers) ? { _tag: 'questions', questions: [question] } : published,
            )
            const asked: unknown[] = []

            const ask: Ask = (questions) => {
                asked.push(questions)

                return Effect.succeed(['left'])
            }

            const ran = yield* interviewSpec({ ...request, finalReview: true }, station, Option.some(ask))

            expect(inputs.map(({ finalReview }) => finalReview)).toEqual([true, true])
            expect(exitCode(ran.result)).toBe(0)
            expect(asked).toEqual([[question]])
            expect(inputs.map((input) => input.answers)).toEqual([
                Option.none(),
                Option.some('1. Which widget?\nAnswer: left'),
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses when the spec branch already exists', (context) =>
        Effect.gen(function* () {
            const { request, git } = specFixture(context)
            git('branch', 'loopfab/spec/fix-widget')
            const { station, inputs } = stationFake(() => published)

            const error = yield* Effect.flip(interviewSpec(request, station, Option.none<Ask>()))

            expect(error).toMatchObject({ _tag: 'Refused', reason: 'branch loopfab/spec/fix-widget already exists' })
            expect(inputs).toHaveLength(0)
        }).pipe(Effect.provide(sandbox)),
    )
})

describe('describeSpecOutcome', () => {
    it('names the problems of a failed check and the repairs made', () => {
        const outcome = {
            _tag: 'check-failed',
            id: 'x',
            base: 'b',
            problems: [{ message: 'a' }, { message: 'b' }],
            reviews: [],
            finalReview: false,
            reviewCandidate: undefined,
            reviewStages: [],
            checks: [
                {
                    _tag: 'exited',
                    exitCode: 1,
                    stdout: '',
                    stderr: '',
                    stdoutTruncated: false,
                    stderrTruncated: false,
                    problems: [],
                },
                {
                    _tag: 'exited',
                    exitCode: 1,
                    stdout: '',
                    stderr: '',
                    stdoutTruncated: false,
                    stderrTruncated: false,
                    problems: [],
                },
            ],
        } as const satisfies SpecOutcome

        expect(describeSpecOutcome(outcome)).toBe('check-failed: 2 problems after 1 repair')
        expect(exitCode({ _tag: 'finished', outcome })).toBe(4)
    })
})

const finding = (severity: string, message: string, scopeQuestion?: string) => ({
    severity,
    location: 'spec.md:3',
    message,
    ...(scopeQuestion !== undefined && { scopeQuestion }),
})

describe('review failure output', () => {
    const run = {
        reviewCandidate: 'tree-2',
        reviews: [
            {
                tree: 'tree-1',
                reviewer: 'behavior',
                result: { _tag: 'complete', findings: [finding('blocker', 'Superseded candidate.')] },
            },
            {
                tree: 'tree-2',
                reviewer: 'behavior',
                result: {
                    _tag: 'complete',
                    findings: [
                        finding('major', 'Say how replay works.', 'Is replay in scope?'),
                        finding('nit', 'Shorter heading.'),
                    ],
                },
            },
        ],
    } as unknown as Parameters<typeof findingLines>[0]

    it('names the reason', () => {
        expect(
            describeSpecOutcome({
                ...run,
                checks: [],
                _tag: 'review-failed',
                reason: 'repairs-exhausted',
            } as unknown as SpecOutcome),
        ).toBe('review-failed: repairs-exhausted')
    })

    it('lists blocking findings of the current candidate only', () => {
        expect(findingLines(run)).toEqual([
            'blocking findings on the current candidate:',
            '- [major; behavior#1] spec.md:3: Say how replay works.',
            '  scope question: Is replay in scope?',
        ])
    })

    it('prints nothing without blocking findings', () => {
        expect(findingLines({ ...run, reviewCandidate: undefined })).toEqual([])
    })
})
