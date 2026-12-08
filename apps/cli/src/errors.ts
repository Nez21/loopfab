import { Effect, Runtime, Schema } from 'effect'

export class Refused extends Schema.TaggedError<Refused>()('Refused', {
    reason: Schema.String,
    workItem: Schema.optionalKey(Schema.String),
}) {}

export class RunEnded extends Schema.TaggedError<RunEnded>()('RunEnded', {
    code: Schema.Int,
    rerunArgs: Schema.optionalKey(Schema.Array(Schema.String)),
    workItem: Schema.optionalKey(Schema.String),
}) {
    get [Runtime.errorExitCode]() {
        return this.code
    }

    get [Runtime.errorReported]() {
        return false
    }
}

export const withRefusalWorkItem = (workItem: string) =>
    Effect.mapError(({ reason }: Refused) => new Refused({ reason, workItem }))
