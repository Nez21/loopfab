import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { exportFile } from '@loopfab/sandbox'
import type { Vm } from '@loopfab/sandbox'
import { Effect, Option, Schema } from 'effect'

import { StageFailure, fromSandbox, stageFailure } from './failure.ts'

export const QUESTIONS_FILE = '/tmp/loopfab-questions.json'
export const MAX_ANSWERS_BYTES = 64 * 1024
const MAX_QUESTIONS_BYTES = 64 * 1024

const Text = (maxLength: number) => Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(maxLength))

export const Question = Schema.Struct({
    question: Text(1000),
    context: Schema.optionalKey(Text(2000)),
    options: Schema.optionalKey(Schema.Array(Text(200)).check(Schema.isMinLength(2), Schema.isMaxLength(6))),
})
export type Question = typeof Question.Type

export const Questions = Schema.Array(Question).check(Schema.isMinLength(1), Schema.isMaxLength(10))

export const InterviewRound = Schema.Struct({ questions: Questions, answers: Schema.String })
export type InterviewRound = typeof InterviewRound.Type

const QuestionsFile = Schema.fromJsonString(Schema.Struct({ questions: Questions }))

export interface InterviewPolicy {
    readonly maxRounds: number
    readonly whenToAsk: string
    readonly withoutQuestions: string
}

export interface Interview {
    readonly rounds: readonly InterviewRound[]
    readonly pending: Option.Option<readonly Question[]>
}

export const emptyInterview: Interview = { rounds: [], pending: Option.none() }

export type Answering =
    | { readonly _tag: 'idle' }
    | { readonly _tag: 'waiting'; readonly questions: readonly Question[] }
    | { readonly _tag: 'answered'; readonly interview: Interview; readonly prompt: string }

export type Collected =
    | { readonly _tag: 'none' }
    | { readonly _tag: 'correct'; readonly prompt: string }
    | { readonly _tag: 'protocol-error' }
    | { readonly _tag: 'asked'; readonly questions: readonly Question[] }

const inputFailure = (operation: string, detail: string) => stageFailure('input', operation, { detail })

export const roundsLeft = (policy: InterviewPolicy, interview: Interview) =>
    Math.max(0, policy.maxRounds - interview.rounds.length)

export const interviewProtocol = (policy: InterviewPolicy, interview: Interview) => {
    const left = roundsLeft(policy, interview)

    return left > 0
        ? [
              policy.whenToAsk,
              `To ask, write ${QUESTIONS_FILE} as {"questions":[{"question":"...","context":"...","options":["...","..."]}]} with 1 to 10 questions (context and 2 to 6 options are optional), then end your turn. The answers arrive in your next turn.`,
              `You can ask ${left} more ${left === 1 ? 'round' : 'rounds'} of questions. Do not ask about anything you can decide yourself.`,
          ].join('\n')
        : `You cannot ask the user any more questions. ${policy.withoutQuestions}`
}

export const withInterview = (policy: InterviewPolicy, interview: Interview, prompt: string) =>
    `${prompt}\n\n${interviewProtocol(policy, interview)}`

export const validateInterview = (policy: InterviewPolicy, answers: Option.Option<string>) => {
    if (!Number.isSafeInteger(policy.maxRounds) || policy.maxRounds < 0) {
        return Effect.fail(new StageFailure({ phase: 'input', operation: 'validate-question-rounds' }))
    }

    if (Option.isSome(answers) && (!/\S/.test(answers.value) || Buffer.byteLength(answers.value) > MAX_ANSWERS_BYTES)) {
        return Effect.fail(
            inputFailure('validate-answers', `answers must be non-empty and at most ${MAX_ANSWERS_BYTES} bytes`),
        )
    }

    return Effect.void
}

export const answerInterview = (
    id: string,
    policy: InterviewPolicy,
    interview: Interview,
    answers: Option.Option<string>,
    continuation: string,
): Effect.Effect<Answering, StageFailure> => {
    if (Option.isNone(interview.pending)) {
        return Option.isSome(answers)
            ? Effect.fail(inputFailure('answer-questions', `run ${id} has no questions waiting for answers`))
            : Effect.succeed({ _tag: 'idle' })
    }

    if (Option.isNone(answers)) {
        return Effect.succeed({ _tag: 'waiting', questions: interview.pending.value })
    }

    const questions = interview.pending.value
    const answered: Interview = {
        rounds: [...interview.rounds, { questions, answers: answers.value }],
        pending: Option.none(),
    }
    const prompt = [
        'The user answered your questions.',
        '',
        'Questions:',
        ...questions.map((question, index) => `${index + 1}. ${question.question}`),
        '',
        'Answers:',
        answers.value.trim(),
        '',
        continuation,
    ].join('\n')

    return Effect.succeed({ _tag: 'answered', interview: answered, prompt: withInterview(policy, answered, prompt) })
}

export const clearQuestions = (vm: Vm) =>
    vm.exec({ cmd: 'rm', args: ['-f', QUESTIONS_FILE] }).pipe(
        Effect.mapError(fromSandbox('capture', 'clear-questions')),
        Effect.flatMap((result) =>
            result.exitCode === 0
                ? Effect.void
                : Effect.fail(
                      stageFailure('capture', 'clear-questions', { exitCode: result.exitCode, detail: result.stderr }),
                  ),
        ),
    )

const readQuestions = Effect.fnUntraced(function* (vm: Vm, directory: string) {
    const hostPath = join(directory, 'questions.json')
    const exported = yield* exportFile(vm, { guestPath: QUESTIONS_FILE, hostPath, maxBytes: MAX_QUESTIONS_BYTES }).pipe(
        Effect.map(() => 'exported' as const),
        Effect.catchTag('ExportRejected', (rejected) =>
            Effect.succeed(rejected.reason === 'missing' ? ('missing' as const) : ('rejected' as const)),
        ),
        Effect.mapError(fromSandbox('capture', 'read-questions')),
    )

    if (exported !== 'exported') {
        return exported === 'missing' ? Option.none() : Option.some(Option.none<readonly Question[]>())
    }

    const text = yield* Effect.tryPromise({
        try: () => readFile(hostPath, 'utf8'),
        catch: () => stageFailure('capture', 'read-questions'),
    })
    const decoded = yield* Schema.decodeUnknownEffect(QuestionsFile)(text, { onExcessProperty: 'error' }).pipe(
        Effect.option,
    )

    return Option.some(Option.map(decoded, (file): readonly Question[] => file.questions))
})

export const collectQuestions = Effect.fnUntraced(function* (
    vm: Vm,
    directory: string,
    policy: InterviewPolicy,
    interview: Interview,
    wasCorrected: boolean,
) {
    if (roundsLeft(policy, interview) === 0) {
        return { _tag: 'none' } satisfies Collected as Collected
    }

    const read = yield* readQuestions(vm, directory)

    if (Option.isNone(read)) {
        return { _tag: 'none' } satisfies Collected as Collected
    }

    if (Option.isSome(read.value)) {
        return { _tag: 'asked', questions: read.value.value } satisfies Collected as Collected
    }

    if (wasCorrected) {
        return { _tag: 'protocol-error' } satisfies Collected as Collected
    }

    const prompt = [
        `${QUESTIONS_FILE} is not valid. It must be a JSON object with a "questions" array of 1 to 10 entries, each with a non-empty "question", an optional "context" and optional "options" of 2 to 6 strings, and no other fields.`,
        'Write it again, or delete it and continue.',
    ].join('\n')

    return { _tag: 'correct', prompt: withInterview(policy, interview, prompt) } satisfies Collected as Collected
})
