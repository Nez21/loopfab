import type { AttemptInput, CheckResult, VmResources } from '@loopfab/attempt'
import type { AgentErrorReason, WorkItem } from '@loopfab/contracts'
import type { DependencyInput } from '@loopfab/dependencies'
import type { Option } from 'effect'

export interface BuildInput extends AttemptInput {
    readonly workItem: WorkItem
    readonly checkImage: string
    readonly check: { readonly command: string; readonly timeoutMs: number; readonly resources: VmResources }
    readonly maxRepairs: number
    readonly fixed: Option.Option<FixedDirectory>
    readonly revision: boolean
    readonly paths: PathRules
    // The repository's `dependencies:` section and the host cache folder, when configured.
    readonly dependencies: Option.Option<DependencyInput>
}

// Globs over repository paths. A candidate that changes a `protected` path ends `gate-changed`;
// changed `dependencyKey` paths are listed on the candidate and on a published outcome.
export interface PathRules {
    readonly protected: readonly string[]
    readonly dependencyKey: readonly string[]
}

export interface BuildCandidate {
    readonly commit: string
    readonly ref: string
    readonly changedTests: readonly string[]
    readonly dependencyFiles: readonly string[]
}

export interface FixedDirectory {
    readonly directory: string
    readonly editable: readonly string[]
}

type BuildDisposition =
    | { readonly _tag: 'quota' | 'no-changes' }
    | { readonly _tag: 'agent-error'; readonly reason: AgentErrorReason; readonly exitCode?: number }
    | { readonly _tag: 'invalid-candidate' }
    | { readonly _tag: 'gate-changed'; readonly path: string }
    | { readonly _tag: 'check-failed' | 'branch-conflict'; readonly check: CheckResult }
    | {
          readonly _tag: 'published'
          readonly branch: string
          readonly commit: string
          readonly check: CheckResult
          readonly dependencyFiles: readonly string[]
      }

export type BuildOutcome = BuildDisposition & {
    readonly id: string
    readonly base: string
    readonly checks: readonly CheckResult[]
    readonly candidates: readonly BuildCandidate[]
}
