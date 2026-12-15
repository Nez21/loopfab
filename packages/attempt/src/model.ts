import type { Agent } from '@loopfab/contracts'
import type { ExecResult, Identity, Mount, SandboxSpec, Vm } from '@loopfab/sandbox'
import type { Effect, Layer, Option } from 'effect'

import type { StageFailure } from './failure.ts'

// Extra mounts for a VM and a step that runs in it after the workspace is cloned.
export interface VmPreparation {
    readonly mounts: readonly Mount[]
    readonly prepare: (vm: Vm) => Effect.Effect<void, StageFailure>
}

export interface AttemptInput {
    readonly repository: string
    readonly base: string
    readonly identity: Identity
    readonly message: string
    readonly agentVm: Omit<SandboxSpec, 'mounts'>
    readonly bindAgent: (vm: Vm) => Layer.Layer<Agent>
    readonly agentPreparation?: VmPreparation
}

export type CommitInput = Pick<AttemptInput, 'base' | 'identity' | 'message'>

export interface InterviewInput {
    readonly maxQuestionRounds: number
    readonly answers: Option.Option<string>
}

export interface VmResources {
    readonly cpus?: number
    readonly memoryMib?: number
}

export interface CheckSpec {
    readonly label: string
    readonly image: string
    readonly command: string
    readonly timeoutMs: number
    readonly resources?: VmResources
    readonly preparation?: VmPreparation
}

export type CheckResult =
    | ({ readonly _tag: 'exited' } & ExecResult)
    | { readonly _tag: 'timed-out'; readonly timeoutMs: number; readonly stdout: string; readonly stderr: string }
