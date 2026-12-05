import { Runtime, Schema } from 'effect'

export class Refused extends Schema.TaggedError<Refused>()('Refused', {
    reason: Schema.String,
}) {}

export class RunEnded extends Schema.TaggedError<RunEnded>()('RunEnded', {
    code: Schema.Int,
}) {
    get [Runtime.errorExitCode]() {
        return this.code
    }

    get [Runtime.errorReported]() {
        return false
    }
}
