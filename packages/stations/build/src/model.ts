import type { Agent, AgentErrorReason, WorkItem } from '@loopfab/contracts'
import type { ExecResult, Identity, SandboxSpec, Vm } from '@loopfab/sandbox'
import { Schema } from 'effect'
import type { Layer } from 'effect'

export interface BuildInput {
    readonly repository: string
    readonly base: string
    readonly workItem: WorkItem
    readonly identity: Identity
    readonly message: string
    readonly agentVm: Omit<SandboxSpec, 'mounts'>
    readonly bindAgent: (vm: Vm) => Layer.Layer<Agent>
    readonly checkImage: string
    readonly check: { readonly command: string; readonly timeoutMs: number }
    readonly maxRepairs: number
}

export type CheckResult =
    | ({ readonly _tag: 'exited' } & ExecResult)
    | { readonly _tag: 'timed-out'; readonly timeoutMs: number; readonly stdout: string; readonly stderr: string }

type BuildDisposition =
    | { readonly _tag: 'quota' | 'no-changes' }
    | { readonly _tag: 'agent-error'; readonly reason: AgentErrorReason; readonly exitCode?: number }
    | { readonly _tag: 'invalid-candidate' }
    | { readonly _tag: 'gate-changed'; readonly path: string }
    | { readonly _tag: 'check-failed' | 'branch-conflict'; readonly check: CheckResult }
    | { readonly _tag: 'published'; readonly branch: string; readonly commit: string; readonly check: CheckResult }

export type BuildOutcome = BuildDisposition & {
    readonly id: string
    readonly base: string
    readonly checks: readonly CheckResult[]
}

export class BuildFailure extends Schema.TaggedError<BuildFailure>()('BuildFailure', {
    phase: Schema.Literals(['input', 'scratch', 'capture', 'intake', 'check', 'publish', 'state']),
    operation: Schema.String,
    exitCode: Schema.optionalKey(Schema.Int),
    detail: Schema.optionalKey(Schema.String),
}) {}
