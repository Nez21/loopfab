import { reportEvent, reportOperation, withEventSource } from '@loopfab/contracts'
import type { Cause, Effect } from 'effect'

import type { SpecQuestion } from './summary.ts'

export const runStage = <A, E, R>(
    effect: Effect.Effect<A, E, R>,
    source: { readonly workItem: string; readonly stage: string; readonly step: string },
    outcome: (value: A) => string,
    failure?: (cause: Cause.Cause<E>) => { readonly outcome: string },
) =>
    withEventSource(
        reportOperation(
            effect,
            { type: 'stage.started', data: {} },
            (data) => ({ type: 'stage.ended', data }),
            (value) => ({ outcome: outcome(value) }),
            failure,
        ),
        source,
    )

export const reportQuestions = (
    source: { readonly workItem: string; readonly stage: string; readonly step: string },
    questions: readonly SpecQuestion[],
    rerunArgs?: readonly string[],
    brief?: string,
) =>
    withEventSource(
        reportEvent({
            type: 'question.asked',
            data: {
                questions: questions.map((question, index) => ({
                    ...(brief !== undefined && { context: brief }),
                    ...question,
                    number: index + 1,
                })),
                ...(rerunArgs !== undefined && { rerunArgs }),
            },
        }),
        source,
    )
