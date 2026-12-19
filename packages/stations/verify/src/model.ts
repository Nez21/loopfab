import type { AttemptInput, VmResources } from '@loopfab/attempt'
import type { AgentErrorReason, SpecConformance } from '@loopfab/contracts'
import type { DependencyInput } from '@loopfab/dependencies'
import type { Option } from 'effect'

import type { Conformance } from './conformance.ts'
import type { DisputeRecord } from './dispute.ts'
import type { ItemVerdict, Regression, VerifyVerdict } from './verdict.ts'

export interface AcceptanceSettings {
    readonly command: string
    readonly paths: readonly string[]
    readonly timeoutMs: number
    readonly resources: VmResources
}

export interface VerifyInput extends AttemptInput {
    readonly id: string
    readonly head: string
    readonly checkImage: string
    readonly acceptance: AcceptanceSettings
    readonly disputes?: string
    readonly maxRepairs: number
    readonly dependencies: Option.Option<DependencyInput>
    readonly conformance: Option.Option<SpecConformance>
}

export interface AcceptanceFile {
    readonly path: string
    readonly mode: string
    readonly blob: string
}

export interface PublishedTests {
    readonly branch: string
    readonly commit: string
}

type VerifyDisposition =
    | { readonly _tag: 'skipped' | 'quota' | 'branch-conflict' }
    | { readonly _tag: 'plan-failed'; readonly detail: string }
    | { readonly _tag: 'agent-error'; readonly reason: AgentErrorReason; readonly exitCode?: number }
    | { readonly _tag: 'invalid-candidate'; readonly path?: string }
    | { readonly _tag: 'plan-disputed'; readonly disputes: readonly DisputeRecord[] }
    | {
          readonly _tag: VerifyVerdict
          readonly items: readonly ItemVerdict[]
          readonly orphans: readonly string[]
          readonly regressions?: readonly Regression[]
          readonly retired?: readonly string[]
          readonly disputes?: readonly DisputeRecord[]
          readonly conformance?: Conformance
          readonly tests?: PublishedTests
          readonly detail?: string
      }

export type VerifyOutcome = VerifyDisposition & {
    readonly id: string
    readonly base: string
    readonly head: string
}
