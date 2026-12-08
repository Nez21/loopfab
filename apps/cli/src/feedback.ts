import { makeGitRunState } from '@loopfab/state-gitref'
import { Effect, Option } from 'effect'

import { Refused } from './errors.ts'
import type { Recorded } from './stage.ts'
import { STAGES } from './stage.ts'

export const MAX_FEEDBACK_BYTES = 64 * 1024

export const withFeedback = (prompt: string, feedback: string) =>
    `${prompt}\n\nAddress this feedback on the current build:\n\n${feedback}`

export const feedbackNamespace = (round: number) => `build-feedback-${round}`

export interface FeedbackRound {
    readonly round: number
    readonly recorded: Recorded
}

const unreadable = (round: number, id: string) => (failure: { readonly operation: string; readonly detail?: string }) =>
    new Refused({ reason: `cannot read feedback build ${round} of ${id}: ${failure.detail ?? failure.operation}` })

const loadRound = (repository: string, id: string, round: number) =>
    STAGES.build
        .load(id)
        .pipe(
            Effect.mapError(unreadable(round, id)),
            Effect.provide(makeGitRunState(repository, feedbackNamespace(round))),
        )

export const lastRound = Effect.fnUntraced(function* (repository: string, id: string) {
    let last = Option.none<FeedbackRound>()

    for (let round = 1; ; round++) {
        const recorded = yield* loadRound(repository, id, round)

        if (Option.isNone(recorded)) {
            return last
        }

        last = Option.some({ round, recorded: recorded.value })
    }
})
