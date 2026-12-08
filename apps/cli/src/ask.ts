import { Effect, Option, Terminal } from 'effect'
import { Prompt } from 'effect/cli'

import { output } from './output.ts'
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

export const redirectAsk = (ask: Option.Option<Ask<Prompt.Environment>>, isJson: boolean) =>
    isJson
        ? Option.map(
              ask,
              (run): Ask<Prompt.Environment> =>
                  (questions) =>
                      Effect.flatMap(Terminal.Terminal, (terminal) =>
                          run(questions).pipe(
                              Effect.provideService(Terminal.Terminal, { ...terminal, display: output.prompt }),
                          ),
                      ),
          )
        : ask
