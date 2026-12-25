import { Context, Schema } from 'effect'
import type { Effect, Option } from 'effect'

export class Quota extends Schema.TaggedError<Quota>()('quota', {}) {}

export const AgentErrorReason = Schema.Literals([
    'configuration',
    'runtime',
    'timeout',
    'network',
    'protocol',
    'turn-failed',
    'exit',
])
export type AgentErrorReason = typeof AgentErrorReason.Type

export class AgentError extends Schema.TaggedError<AgentError>()('agent-error', {
    reason: AgentErrorReason,
    exitCode: Schema.optionalKey(Schema.Int),
}) {}

export interface AgentSession {
    readonly files: ReadonlyMap<string, Uint8Array>
}

interface FileChange {
    readonly path: string
    readonly kind: 'add' | 'update' | 'delete'
}

export type TranscriptItem =
    | { readonly type: 'agent.message'; readonly data: { readonly itemId: string; readonly text: string } }
    | { readonly type: 'agent.command.started'; readonly data: { readonly itemId: string; readonly command: string } }
    | {
          readonly type: 'agent.command.ended'
          readonly data: {
              readonly itemId: string
              readonly command: string
              readonly output?: string
              readonly exitCode?: number
          }
      }
    | {
          readonly type: 'agent.files.changed'
          readonly data: {
              readonly itemId: string
              readonly changes: readonly FileChange[]
              readonly outcome: 'applied' | 'failed'
          }
      }

export type TranscriptSink = (item: TranscriptItem) => Effect.Effect<void>

export interface TokenUsage {
    readonly input: number
    readonly cachedInput: number
    readonly cacheWriteInput?: number
    readonly output: number
    readonly reasoningOutput: number
}

export interface TurnReport {
    readonly usage?: TokenUsage
}

export class Agent extends Context.Service<
    Agent,
    {
        readonly run: (prompt: string, transcript?: TranscriptSink) => Effect.Effect<TurnReport, Quota | AgentError>
        readonly save: Effect.Effect<Option.Option<AgentSession>, AgentError>
        readonly restore: (session: AgentSession) => Effect.Effect<void, AgentError>
    }
>()('@loopfab/contracts/Agent') {}
