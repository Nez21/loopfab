import { RunNamespace, reportEvent, reportOperation, withEventSource } from '@loopfab/contracts'
import { Effect, Option } from 'effect'

import type { SpecQuestion } from './summary.ts'

export const runStage = <A, E, R>(
    effect: Effect.Effect<A, E, R>,
    source: { readonly workItem: string; readonly stage: string; readonly step: string },
    namespace: string | undefined,
    outcome: (value: A) => string,
) =>
    withEventSource(
        reportOperation(
            effect,
            { type: 'stage.started', data: {} },
            (data) => ({ type: 'stage.ended', data }),
            (value) => ({ outcome: outcome(value) }),
        ).pipe(Effect.provideService(RunNamespace, Option.fromNullishOr(namespace))),
        source,
    )

export const reportQuestions = (
    source: { readonly workItem: string; readonly stage: string; readonly step: string },
    questions: readonly SpecQuestion[],
    rerun: string,
) =>
    withEventSource(
        reportEvent({
            type: 'question.asked',
            data: { questions: questions.map((question, index) => ({ ...question, number: index + 1 })), rerun },
        }),
        source,
    )
