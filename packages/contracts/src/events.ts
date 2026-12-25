import { Cause, Clock, Context, Effect, Option } from 'effect'

import type { AgentErrorReason, TokenUsage, TranscriptItem } from './agent.ts'
import type { RunStatus } from './run-state.ts'
import { runReferencePrefixes } from './run-state.ts'

export interface EventSource {
    readonly workItem?: string
    readonly stage?: string
    readonly step?: string
    readonly vm?: string
    readonly turn?: string
    readonly turnLabel?: string
    readonly group?: string
    readonly reviewer?: string
}

export interface EventResult {
    readonly outcome: string
    readonly reason?: AgentErrorReason
    readonly exitCode?: number
}

type Timed<Data> = Data & { readonly durationMs: number }

interface Question {
    readonly question: string
    readonly context?: string
    readonly options?: readonly string[]
}

interface ReviewPreview {
    readonly base: string
    readonly head: string
    readonly rules: readonly string[]
    readonly files: readonly {
        readonly _tag: 'reviewed' | 'skipped'
        readonly file: { readonly path: string; readonly previousPath?: string }
        readonly rules?: readonly string[]
        readonly reason?: string
    }[]
    readonly groups: readonly {
        readonly files: readonly string[]
        readonly lines: number
        readonly rules: readonly string[]
    }[]
}

type LifecycleEvent =
    | { readonly type: 'stage.started'; readonly data: Record<string, never> }
    | { readonly type: 'turn.started'; readonly data: { readonly prompt?: string } }
    | { readonly type: 'stage.ended'; readonly data: Timed<EventResult> }
    | { readonly type: 'turn.ended'; readonly data: Timed<EventResult & { readonly usage?: TokenUsage }> }
    | { readonly type: 'check.started' | 'review.group.started'; readonly data: { readonly name: string } }
    | {
          readonly type: 'check.ended' | 'review.group.ended'
          readonly data: Timed<EventResult> & { readonly name: string }
      }
    | {
          readonly type: 'question.asked'
          readonly data: {
              readonly questions: readonly (Question & { readonly number: number })[]
              readonly rerun?: string
              readonly rerunArgs?: readonly string[]
          }
      }
    | {
          readonly type: 'run.state.saved'
          readonly data: {
              readonly ref: string
              readonly revision: string
              readonly status: RunStatus
              readonly checkpointRef?: string
              readonly checkpointCommit?: string
          }
      }
    | { readonly type: 'published'; readonly data: { readonly branch: string; readonly commit: string } }
    | {
          readonly type: 'command.ended'
          readonly data: EventResult & {
              readonly exitCode: number
              readonly preview?: ReviewPreview
              readonly rerun?: string
              readonly rerunArgs?: readonly string[]
          }
      }

export type RunEvent = TranscriptItem | LifecycleEvent

export const EventReporter = Context.Reference<(source: EventSource, event: RunEvent) => Effect.Effect<void>>(
    '@loopfab/contracts/EventReporter',
    { defaultValue: () => () => Effect.void },
)

const RunEventSource = Context.Reference<EventSource>('@loopfab/contracts/EventSource', {
    defaultValue: () => ({}),
})

export const reportEvent = (event: RunEvent) =>
    Effect.flatMap(EventReporter, (report) => Effect.flatMap(RunEventSource, (source) => report(source, event)))

export const withEventSource = <A, E, R>(effect: Effect.Effect<A, E, R>, source: EventSource) =>
    Effect.flatMap(RunEventSource, (parent) =>
        effect.pipe(Effect.provideService(RunEventSource, { ...parent, ...source })),
    )

export const reportOperation = <A, E, R, Result extends EventResult = EventResult>(
    operation: Effect.Effect<A, E, R>,
    start: Extract<RunEvent, { readonly type: `${string}.started` }>,
    ended: (result: Timed<Result | EventResult>) => RunEvent,
    result: (value: A) => Result,
    failure: (cause: Cause.Cause<E>) => EventResult = (cause) => ({
        outcome: Cause.hasInterruptsOnly(cause) ? 'interrupted' : 'failed',
    }),
) =>
    Effect.uninterruptibleMask((restore) =>
        restore(reportEvent(start)).pipe(
            Effect.andThen(Clock.currentTimeMillis),
            Effect.flatMap((startedAt) =>
                restore(operation).pipe(
                    Effect.onExit((exit) =>
                        Effect.flatMap(Clock.currentTimeMillis, (endedAt) =>
                            reportEvent(
                                ended({
                                    ...(exit._tag === 'Success' ? result(exit.value) : failure(exit.cause)),
                                    durationMs: Math.max(0, Math.round(endedAt - startedAt)),
                                }),
                            ),
                        ),
                    ),
                ),
            ),
        ),
    )

export const reportSaved = Effect.fnUntraced(function* (
    namespace: string,
    id: string,
    revision: string,
    status: RunStatus,
    checkpoint: Option.Option<string>,
) {
    const { runs, checkpoints } = runReferencePrefixes(namespace)
    yield* reportEvent({
        type: 'run.state.saved',
        data: {
            ref: runs + id,
            revision,
            status,
            ...(Option.isSome(checkpoint) && {
                checkpointRef: checkpoints + id,
                checkpointCommit: checkpoint.value,
            }),
        },
    })
})
