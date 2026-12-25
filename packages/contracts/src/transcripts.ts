import { Context, Schema } from 'effect'
import type { Effect, Option } from 'effect'

import { WorkItemId } from './work-item.ts'

export class TranscriptError extends Schema.TaggedError<TranscriptError>()('transcript-error', {
    operation: Schema.String,
    id: Schema.optionalKey(Schema.String),
    detail: Schema.optionalKey(Schema.String),
}) {}

const isWorkItemId = Schema.is(WorkItemId)

export const transcriptInputProblem = (id: string): string | undefined =>
    isWorkItemId(id) ? undefined : 'invalid work item ID'

export const transcriptReferencePrefix = 'refs/loopfab/transcripts/'

export class Transcripts extends Context.Service<
    Transcripts,
    {
        readonly add: (id: string, transcript: string) => Effect.Effect<void, TranscriptError>
        readonly list: (id: string) => Effect.Effect<readonly number[], TranscriptError>
        readonly read: (id: string, number: number) => Effect.Effect<Option.Option<string>, TranscriptError>
    }
>()('@loopfab/contracts/Transcripts') {}
