import { Effect } from 'effect'
import type { Terminal } from 'effect'
import { Prompt } from 'effect/cli'

import type { SpecQuestion } from './summary.ts'

export type Ask<R = never> = (
    questions: readonly SpecQuestion[],
) => Effect.Effect<readonly string[], Terminal.QuitError, R>

export const askInTerminal: Ask<Prompt.Environment> = Effect.fnUntraced(function* (questions) {
    const replies: string[] = []

    for (const index of questions.keys()) {
        replies.push(yield* Prompt.run(Prompt.String({ message: `Answer ${index + 1}` })))
    }

    return replies
})
