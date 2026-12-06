import { Context, Schema } from 'effect'
import type { Effect, Option } from 'effect'

export class Quota extends Schema.TaggedError<Quota>()('quota', {}) {}

export const AgentErrorReason = Schema.Literals([
    'configuration',
    'runtime',
    'timeout',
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

export class Agent extends Context.Service<
    Agent,
    {
        readonly run: (prompt: string) => Effect.Effect<void, Quota | AgentError>
        readonly save: Effect.Effect<Option.Option<AgentSession>, AgentError>
        readonly restore: (session: AgentSession) => Effect.Effect<void, AgentError>
    }
>()('@loopfab/contracts/Agent') {}
