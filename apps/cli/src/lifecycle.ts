import { reportEvent, reportOperation, withEventSource } from '@loopfab/contracts'
import type { Effect } from 'effect'

import { shellCommand } from './rerun.ts'
import type { SpecQuestion } from './summary.ts'

export const runStage = <A, E, R>(
    effect: Effect.Effect<A, E, R>,
    source: { readonly workItem: string; readonly stage: string; readonly step: string },
    outcome: (value: A) => string,
) =>
    withEventSource(
        reportOperation(
            effect,
            { type: 'stage.started', data: {} },
            (data) => ({ type: 'stage.ended', data }),
            (value) => ({ outcome: outcome(value) }),
        ),
        source,
    )

export const reportQuestions = (
    source: { readonly workItem: string; readonly stage: string; readonly step: string },
    questions: readonly SpecQuestion[],
    rerunArgs: readonly string[],
) =>
    withEventSource(
        reportEvent({
            type: 'question.asked',
            data: {
                questions: questions.map((question, index) => ({ ...question, number: index + 1 })),
                rerun: shellCommand(rerunArgs),
                rerunArgs,
            },
        }),
        source,
    )
