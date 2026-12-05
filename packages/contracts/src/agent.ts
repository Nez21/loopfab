import { Context, Schema } from 'effect'
import type { Effect } from 'effect'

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

export class Agent extends Context.Service<
    Agent,
    {
        readonly run: (prompt: string) => Effect.Effect<void, Quota | AgentError>
    }
>()('@loopfab/contracts/Agent') {}
