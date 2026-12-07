import type { Agent } from '@loopfab/contracts'
import type { ExecResult, Identity, SandboxSpec, Vm } from '@loopfab/sandbox'
import type { Layer, Option } from 'effect'

export interface AttemptInput {
    readonly repository: string
    readonly base: string
    readonly identity: Identity
    readonly message: string
    readonly agentVm: Omit<SandboxSpec, 'mounts'>
    readonly bindAgent: (vm: Vm) => Layer.Layer<Agent>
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
}

export type CheckResult =
    | ({ readonly _tag: 'exited' } & ExecResult)
    | { readonly _tag: 'timed-out'; readonly timeoutMs: number; readonly stdout: string; readonly stderr: string }
