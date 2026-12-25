import { Context, Schema } from 'effect'
import type { Effect, Option } from 'effect'

import { WorkItemId } from './work-item.ts'

export interface TelemetryLog {
    readonly id: string
    readonly appendedAt: number
}

export class TelemetryError extends Schema.TaggedError<TelemetryError>()('telemetry-error', {
    operation: Schema.String,
    id: Schema.optionalKey(Schema.String),
    detail: Schema.optionalKey(Schema.String),
}) {}

const isWorkItemId = Schema.is(WorkItemId)

export const telemetryInputProblem = (id: string, entry: string): string | undefined =>
    isWorkItemId(id) ? (/[\r\n]/.test(entry) ? 'entry contains a newline' : undefined) : 'invalid work item ID'

export const telemetryReferencePrefix = 'refs/loopfab/telemetry/'

export class Telemetry extends Context.Service<
    Telemetry,
    {
        readonly append: (id: string, entry: string) => Effect.Effect<void, TelemetryError>
        readonly read: (id: string) => Effect.Effect<Option.Option<readonly string[]>, TelemetryError>
        readonly list: Effect.Effect<readonly TelemetryLog[], TelemetryError>
    }
>()('@loopfab/contracts/Telemetry') {}
