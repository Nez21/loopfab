import { Context, Schema } from 'effect'
import type { Effect, Option } from 'effect'

export const RunStatus = Schema.Literals(['running', 'paused', 'finished'])
export type RunStatus = typeof RunStatus.Type

export interface RunSnapshot {
    readonly status: RunStatus
    readonly checkpoint: Option.Option<string>
    readonly files: ReadonlyMap<string, Uint8Array>
}

export interface StoredRun extends RunSnapshot {
    readonly id: string
    readonly revision: string
}

export interface RunSummary {
    readonly id: string
    readonly status: RunStatus
    readonly revision: string
}

export class RunConflict extends Schema.TaggedError<RunConflict>()('run-conflict', {
    id: Schema.String,
}) {}

export class RunStateError extends Schema.TaggedError<RunStateError>()('run-state-error', {
    operation: Schema.String,
    id: Schema.optionalKey(Schema.String),
    detail: Schema.optionalKey(Schema.String),
}) {}

export const isRunFilePath = (path: string): boolean =>
    path.length > 0 &&
    !path.includes('\0') &&
    path
        .split('/')
        .every((segment) => segment !== '' && segment !== '.' && segment !== '..' && segment.toLowerCase() !== '.git')

export class RunState extends Context.Service<
    RunState,
    {
        readonly namespace?: string
        readonly load: (id: string) => Effect.Effect<Option.Option<StoredRun>, RunStateError>
        readonly save: (
            id: string,
            snapshot: RunSnapshot,
            expected: Option.Option<string>,
        ) => Effect.Effect<string, RunConflict | RunStateError>
        readonly list: Effect.Effect<readonly RunSummary[], RunStateError>
    }
>()('@loopfab/contracts/RunState') {}

export const runReferencePrefixes = (namespace: string) => ({
    runs: `refs/loopfab/runs/${namespace}/`,
    checkpoints: `refs/loopfab/checkpoints/${namespace}/`,
})
