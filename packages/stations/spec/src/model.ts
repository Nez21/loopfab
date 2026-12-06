import type { AttemptInput, CheckResult, InterviewInput, Question } from '@loopfab/attempt'
import type { AgentErrorReason, SpecProblem, WorkItem } from '@loopfab/contracts'
import type { Option } from 'effect'

import type { Review } from './review.ts'

export interface SpecInput extends AttemptInput, InterviewInput {
    readonly workItem: WorkItem
    readonly checkImage: string
    readonly checkTimeoutMs: number
    readonly maxRepairs: number
    readonly feedback: Option.Option<string>
    readonly finalReview?: boolean
}

export const REVIEW_FAILURES = [
    'repairs-exhausted',
    'unanswerable-questions',
    'invalid-dispatch',
    'missing-prompt',
    'missing-prior-report',
    'incomplete-report',
] as const

export type ReviewFailure = (typeof REVIEW_FAILURES)[number]

export type SpecCheck = CheckResult & { readonly problems: readonly SpecProblem[] }

type SpecDisposition =
    | { readonly _tag: 'quota' | 'no-changes' | 'invalid-candidate' }
    | { readonly _tag: 'agent-error'; readonly reason: AgentErrorReason; readonly exitCode?: number }
    | { readonly _tag: 'questions'; readonly questions: readonly Question[] }
    | { readonly _tag: 'check-failed'; readonly problems: readonly SpecProblem[] }
    | { readonly _tag: 'review-failed'; readonly reason?: ReviewFailure }
    | { readonly _tag: 'branch-conflict' }
    | { readonly _tag: 'planning-failed' }
    | { readonly _tag: 'published'; readonly branch: string; readonly commit: string }

export type SpecOutcome = SpecDisposition & {
    readonly id: string
    readonly base: string
    readonly checks: readonly SpecCheck[]
    readonly reviews: readonly Review[]
    readonly finalReview: boolean
    readonly planning?: PlanningProgress
    readonly reviewCandidate: string | undefined
    readonly reviewStages: readonly ReviewStageProgress[]
}

export interface ReviewStageProgress {
    readonly name: string
    readonly assignments: readonly string[]
}

export interface PlanningProgress {
    readonly phase: 'exploring' | 'drafting' | 'readiness' | 'reviewing' | 'alignment' | 'aligned'
    readonly brief?: string
}
