import { Runtime, Schema } from 'effect'

export class Refused extends Schema.TaggedError<Refused>()('Refused', {
    reason: Schema.String,
}) {}

export class RunEnded extends Schema.TaggedError<RunEnded>()('RunEnded', {
    code: Schema.Int,
    workItem: Schema.optionalKey(Schema.String),
}) {
    get [Runtime.errorExitCode]() {
        return this.code
    }

    get [Runtime.errorReported]() {
        return false
    }
}
