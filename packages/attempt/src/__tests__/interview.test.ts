import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { Sandbox } from '@loopfab/sandbox'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Effect, Option } from 'effect'
import type { TestContext } from 'vitest'

import {
    MAX_ANSWERS_BYTES,
    QUESTIONS_FILE,
    answerInterview,
    clearQuestions,
    collectQuestions,
    emptyInterview,
    interviewProtocol,
    recordReader,
    recordWriter,
    validateInterview,
} from '../index.ts'
import type { Interview, InterviewPolicy } from '../index.ts'

const policy: InterviewPolicy = {
    maxRounds: 2,
    whenToAsk: 'Ask before you start.',
    withoutQuestions: 'Note your assumptions.',
}

const asked: Interview = { rounds: [], pending: Option.some([{ question: 'Which API?' }]) }

const temporaryDirectory = (context: TestContext) => {
    const directory = mkdtempSync(join(tmpdir(), 'loopfab-interview-'))
    context.onTestFinished(() => rmSync(directory, { recursive: true, force: true }))

    return directory
}

const vmWith = (files: Readonly<Record<string, string>>, rmExit = 0) => {
    const fake = makeSandboxFake({ files, scripts: [{ argv: ['rm'], reply: { exitCode: rmExit, stderr: 'busy' } }] })

    return Effect.gen(function* () {
        const sandbox = yield* Sandbox
        const vm = yield* sandbox.create({ label: 'interview', image: 'image@sha256:' + 'a'.repeat(64) })

        return { vm, fake }
    }).pipe(Effect.provide(fake.layer))
}

const collect = (context: TestContext, file?: string, interview = emptyInterview, wasCorrected = false) =>
    Effect.gen(function* () {
        const { vm } = yield* vmWith(file === undefined ? {} : { [QUESTIONS_FILE]: file })

        return yield* collectQuestions(vm, temporaryDirectory(context), policy, interview, wasCorrected)
    })

describe('agent questions', () => {
    it.effect('finds no questions when the agent wrote no file', (context) =>
        Effect.gen(function* () {
            expect(yield* collect(context)).toEqual({ _tag: 'none' })
        }),
    )

    it.effect('reads a valid questions file', (context) =>
        Effect.gen(function* () {
            const file = JSON.stringify({
                questions: [{ question: 'Which API?', context: 'Two exist.', options: ['REST', 'gRPC'] }],
            })

            expect(yield* collect(context, file)).toEqual({
                _tag: 'asked',
                questions: [{ question: 'Which API?', context: 'Two exist.', options: ['REST', 'gRPC'] }],
            })
        }),
    )

    it.effect.each([
        ['invalid JSON', '{'],
        ['an extra field', JSON.stringify({ questions: [{ question: 'Why?', reason: 'x' }] })],
        ['no questions', JSON.stringify({ questions: [] })],
        ['eleven questions', JSON.stringify({ questions: Array.from({ length: 11 }, () => ({ question: 'Q?' })) })],
        ['a blank question', JSON.stringify({ questions: [{ question: ' ' }] })],
        ['one option', JSON.stringify({ questions: [{ question: 'Q?', options: ['only'] }] })],
    ])('asks for a correction of a file with %s', ([, file], context) =>
        Effect.gen(function* () {
            const collected = yield* collect(context, file)

            expect(collected._tag).toBe('correct')
            expect(collected._tag === 'correct' && collected.prompt).toContain(`${QUESTIONS_FILE} is not valid`)
            expect(collected._tag === 'correct' && collected.prompt).toContain('You can ask 2 more rounds')
        }),
    )

    it.effect('reports a protocol error when the corrected file is still malformed', (context) =>
        Effect.gen(function* () {
            expect(yield* collect(context, '{', emptyInterview, true)).toEqual({ _tag: 'protocol-error' })
        }),
    )

    it.effect('ignores the file when no rounds remain', (context) =>
        Effect.gen(function* () {
            const spent: Interview = {
                rounds: [
                    { questions: [{ question: 'A?' }], answers: 'a' },
                    { questions: [{ question: 'B?' }], answers: 'b' },
                ],
                pending: Option.none(),
            }

            expect(yield* collect(context, '{', spent)).toEqual({ _tag: 'none' })
        }),
    )

    it.effect('deletes the questions file before a turn', () =>
        Effect.gen(function* () {
            const { vm, fake } = yield* vmWith({})
            yield* clearQuestions(vm)

            expect(fake.commands().at(-1)).toMatchObject({ cmd: 'rm', args: ['-f', QUESTIONS_FILE] })
        }),
    )

    it.effect('fails in phase capture when the file cannot be deleted', () =>
        Effect.gen(function* () {
            const { vm } = yield* vmWith({}, 1)
            const error = yield* Effect.flip(clearQuestions(vm))

            expect(error).toMatchObject({ phase: 'capture', operation: 'clear-questions', exitCode: 1, detail: 'busy' })
        }),
    )
})

describe('interview prompts', () => {
    it('adds the station guidance and the rounds left', () => {
        const protocol = interviewProtocol(policy, {
            rounds: [{ questions: [{ question: 'A?' }], answers: 'a' }],
            pending: Option.none(),
        })

        expect(protocol).toContain('Ask before you start.')
        expect(protocol).toContain(`write ${QUESTIONS_FILE}`)
        expect(protocol).toContain('You can ask 1 more round of questions.')
    })

    it('tells the agent to go on without questions when no rounds remain', () => {
        expect(interviewProtocol({ ...policy, maxRounds: 0 }, emptyInterview)).toBe(
            'You cannot ask the user any more questions. Note your assumptions.',
        )
    })
})

describe('answering an interview', () => {
    it.effect('is idle without pending questions or answers', () =>
        Effect.gen(function* () {
            expect(yield* answerInterview('run', policy, emptyInterview, Option.none(), 'Go on.')).toEqual({
                _tag: 'idle',
            })
        }),
    )

    it.effect('waits while questions are pending and no answers are given', () =>
        Effect.gen(function* () {
            expect(yield* answerInterview('run', policy, asked, Option.none(), 'Go on.')).toEqual({
                _tag: 'waiting',
                questions: [{ question: 'Which API?' }],
            })
        }),
    )

    it.effect('records the round and builds the answers prompt', () =>
        Effect.gen(function* () {
            const answering = yield* answerInterview('run', policy, asked, Option.some(' Use REST.\n'), 'Go on.')

            expect(answering).toMatchObject({
                _tag: 'answered',
                interview: {
                    rounds: [{ questions: [{ question: 'Which API?' }], answers: ' Use REST.\n' }],
                    pending: Option.none(),
                },
            })
            expect(answering._tag === 'answered' && answering.prompt).toContain(
                'Questions:\n1. Which API?\n\nAnswers:\nUse REST.\n\nGo on.\n\nAsk before you start.',
            )
            expect(answering._tag === 'answered' && answering.prompt).toContain('You can ask 1 more round')
        }),
    )

    it.effect('fails in phase input when answers come without pending questions', () =>
        Effect.gen(function* () {
            const error = yield* Effect.flip(answerInterview('run', policy, emptyInterview, Option.some('x'), ''))

            expect(error).toMatchObject({ phase: 'input', operation: 'answer-questions' })
        }),
    )

    it.effect.each([
        ['negative rounds', { ...policy, maxRounds: -1 }, Option.none<string>(), 'validate-question-rounds'],
        ['fractional rounds', { ...policy, maxRounds: 1.5 }, Option.none<string>(), 'validate-question-rounds'],
        ['blank answers', policy, Option.some(' \n'), 'validate-answers'],
        ['oversized answers', policy, Option.some('x'.repeat(MAX_ANSWERS_BYTES + 1)), 'validate-answers'],
    ] as const)('rejects %s', ([, rejected, answers, operation]) =>
        Effect.gen(function* () {
            const error = yield* Effect.flip(validateInterview(rejected, answers))

            expect(error).toMatchObject({ phase: 'input', operation })
        }),
    )
})

describe('interview record', () => {
    it.effect('round-trips through interview.json', () =>
        Effect.gen(function* () {
            const interview: Interview = {
                rounds: [{ questions: [{ question: 'A?', options: ['x', 'y'] }], answers: 'x' }],
                pending: Option.some([{ question: 'B?', context: 'why' }]),
            }
            const writer = recordWriter()
            writer.interview(interview)

            expect(writer.files.keys().toArray()).toEqual(['interview.json'])
            expect(yield* recordReader('run', writer.files).interview()).toEqual(interview)
        }),
    )

    it.effect('reads an empty interview from a record without one', () =>
        Effect.gen(function* () {
            expect(yield* recordReader('run', new Map()).interview()).toEqual(emptyInterview)
        }),
    )

    it.effect('rejects an unreadable interview', () =>
        Effect.gen(function* () {
            const files = new Map([['interview.json', new TextEncoder().encode('{"version":2}')]])
            const error = yield* Effect.flip(recordReader('run', files).interview())

            expect(error).toMatchObject({ phase: 'state', operation: 'read-run' })
        }),
    )
})
