import type { StageFailure } from '@loopfab/build'
import type { RunState, Spec } from '@loopfab/contracts'
import type { Sandbox } from '@loopfab/sandbox'
import type { SpecInput, SpecOutcome } from '@loopfab/spec'
import { makeOpenSpec } from '@loopfab/spec-egm-openspec'
import { makeGitRunState } from '@loopfab/state-gitref'
import { Effect, Layer, Option } from 'effect'

import { attemptInput } from './agent.ts'
import type { Ask } from './ask.ts'
import { commitMessage } from './config.ts'
import { Refused, RunEnded, withRefusalWorkItem } from './errors.ts'
import { runStage, reportQuestions } from './lifecycle.ts'
import { output } from './output.ts'
import { preflight } from './preflight.ts'
import type { SpecRequest } from './request.ts'
import { specSettings } from './settings.ts'
import { STAGES } from './stage.ts'
import { formatAnswers, planningLines, questionLines } from './summary.ts'
import type { SpecResult } from './summary.ts'

export type SpecStation = (input: SpecInput) => Effect.Effect<SpecOutcome, StageFailure, Sandbox | RunState | Spec>

export const specIssue = Effect.fn('cli.spec')(function* (request: SpecRequest, station: SpecStation) {
    const prepared = yield* preflight(request, STAGES.spec).pipe(Effect.provide(makeOpenSpec()))

    return yield* Effect.gen(function* () {
        const recorded = Option.getOrUndefined(prepared.recorded)

        if (request.finalReview && recorded?.finalReview === false) {
            return yield* new Refused({ reason: `run ${prepared.workItem.id} did not request final review` })
        }

        const settings = yield* specSettings(request, prepared)
        const attempt = yield* attemptInput(
            request,
            settings.agent,
            prepared,
            commitMessage(prepared.config, 'spec', prepared.workItem.id),
        )

        const result: SpecResult = yield* runStage(
            station({
                ...attempt,
                checkTimeoutMs: settings.checkTimeoutMs,
                maxRepairs: settings.maxRepairs,
                maxQuestionRounds: settings.maxQuestionRounds,
                ...(request.finalReview && { finalReview: true }),
                answers: request.answers,
                feedback: Option.none(),
            }),
            { workItem: prepared.workItem.id, stage: 'spec', step: 'spec' },
            (outcome) => outcome._tag,
        ).pipe(
            Effect.map((outcome) => ({ _tag: 'finished', outcome }) as const),
            Effect.catchTag('StageFailure', (failure) => Effect.succeed({ _tag: 'failed', failure } as const)),
            Effect.provide(Layer.merge(makeGitRunState(prepared.repository, 'spec'), makeOpenSpec())),
        )

        const finalReview =
            recorded?.finalReview ??
            (result._tag === 'finished' ? result.outcome.finalReview : (request.finalReview ?? false))

        return { id: prepared.workItem.id, resumed: recorded !== undefined, finalReview, result }
    }).pipe(withRefusalWorkItem(prepared.workItem.id))
}, Effect.scoped)

export const interviewSpec = Effect.fn('cli.spec.interview')(function* <R>(
    request: SpecRequest,
    station: SpecStation,
    ask: Option.Option<Ask<R>>,
    rerunArgs?: (hasFinalReview: boolean) => readonly string[],
) {
    let answers = request.answers

    for (;;) {
        const ran = yield* specIssue({ ...request, answers }, station)
        const { result } = ran

        if (result._tag === 'failed' || result.outcome._tag !== 'questions') {
            return ran
        }

        const { questions } = result.outcome
        yield* reportQuestions(
            { workItem: ran.id, stage: 'spec', step: 'spec' },
            questions,
            rerunArgs?.(ran.finalReview),
            result.outcome.planning?.phase === 'alignment' ? result.outcome.planning.brief : undefined,
        )

        if (Option.isNone(ask)) {
            return ran
        }

        yield* Effect.forEach(
            [
                `questions from run ${ran.id}:`,
                ...planningLines(result.outcome.planning, 'spec'),
                ...questionLines(questions, 'spec'),
            ],
            output.log,
            {
                discard: true,
            },
        )
        answers = Option.some(
            formatAnswers(
                questions,
                yield* ask.value(questions).pipe(Effect.mapError(() => new RunEnded({ code: 130, workItem: ran.id }))),
            ),
        )
    }
})
