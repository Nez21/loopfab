import { Schema } from 'effect'

import type { Effort, EffortSettings } from './effort.ts'

export class ReviewRefused extends Schema.TaggedError<ReviewRefused>()('ReviewRefused', {
    reason: Schema.String,
}) {}

export interface SelectionSettings {
    readonly include: readonly string[]
    readonly exclude: readonly string[]
    readonly maxFileLines: number
}

export interface ReviewPlanInput {
    readonly repository: string
    readonly base: string
    readonly head: string
    readonly selection: SelectionSettings
    readonly effort?: EffortSettings
    readonly specDirectory?: string
}

export type ChangeStatus = 'added' | 'modified' | 'renamed' | 'deleted' | 'type-changed'

export interface ChangedFile {
    readonly path: string
    readonly previousPath?: string
    readonly status: ChangeStatus
    readonly mode: string
    readonly binary: boolean
    readonly lines: number
}

export const SKIP_REASONS = [
    'deleted',
    'not-a-file',
    'binary',
    'secret',
    'excluded',
    'lockfile',
    'too-large',
    'over-limit',
] as const

export type SkipReason = (typeof SKIP_REASONS)[number]

export type FileDecision =
    | { readonly _tag: 'reviewed'; readonly file: ChangedFile; readonly rules: readonly string[] }
    | { readonly _tag: 'skipped'; readonly file: ChangedFile; readonly reason: SkipReason }

export const LENSES = ['tests', 'contracts', 'security', 'performance'] as const
export type Lens = (typeof LENSES)[number]

export interface ReviewRule {
    readonly id: string
    readonly path: string
    readonly paths: readonly string[]
    readonly exclude: readonly string[]
    readonly tags: readonly Lens[]
    readonly description?: string
    readonly text: string
}

export interface ReviewGroup {
    readonly files: readonly string[]
    readonly lines: number
    readonly rules: readonly string[]
}

export interface ReviewPlan {
    readonly base: string
    readonly head: string
    readonly files: readonly FileDecision[]
    readonly rules: readonly ReviewRule[]
    readonly groups: readonly ReviewGroup[]
    readonly effort: Effort
    readonly specChange: boolean
}
