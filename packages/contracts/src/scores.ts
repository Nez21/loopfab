import { Context, Schema } from 'effect'
import type { Effect, Option } from 'effect'

export class ScoresError extends Schema.TaggedError<ScoresError>()('scores-error', {
    operation: Schema.String,
    id: Schema.optionalKey(Schema.String),
    detail: Schema.optionalKey(Schema.String),
}) {}

export const scoresReferencePrefix = 'refs/loopfab/scores/'

export class Scores extends Context.Service<
    Scores,
    {
        readonly append: (id: string, entry: string) => Effect.Effect<void, ScoresError>
        readonly read: (id: string) => Effect.Effect<Option.Option<readonly string[]>, ScoresError>
    }
>()('@loopfab/contracts/Scores') {}
