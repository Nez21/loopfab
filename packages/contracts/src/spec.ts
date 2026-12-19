import { Context, Schema } from 'effect'
import type { Effect } from 'effect'

import type { WorkItem } from './work-item.ts'

export interface SpecReviewAssignment {
    readonly id: string
    readonly prompt?: string
    readonly workspace?: 'repository' | 'draft'
    readonly priorReports?: readonly string[]
    readonly report?: 'comprehension' | 'false-compromise'
}

export interface SpecReviewStage {
    readonly name: string
    readonly assignments: readonly SpecReviewAssignment[]
}

export interface SpecDraft {
    readonly directory: string
    readonly prompt: string
    readonly brainstorm?: {
        readonly prompt: string
        readonly reviewers: readonly { readonly id: string; readonly prompt: string }[]
    }
    readonly review?: {
        readonly prompt: string
        readonly implementationFile: string
        readonly implementationHeading: string
        readonly stages: readonly SpecReviewStage[]
    }
}

export interface SpecImplementation {
    readonly directory: string
    readonly prompt: string
    readonly editable: readonly string[]
}

export interface SpecConformance {
    readonly directory: string
    readonly prompt: string
}

export interface SpecArchive {
    readonly directory: string
    readonly command: string
    readonly paths: readonly string[]
}

export interface SpecScenario {
    readonly capability: string
    readonly requirement: string
    readonly scenario: string
    readonly operation: 'added' | 'modified' | 'removed'
    readonly text: string
}

export interface CheckOutput {
    readonly exitCode: number
    readonly stdout: string
    readonly stderr: string
}

export interface SpecProblem {
    readonly path?: string
    readonly message: string
}

export interface SpecScenarios {
    readonly command: string
    readonly read: (output: CheckOutput) => Effect.Effect<readonly SpecScenario[], SpecError>
}

export class SpecError extends Schema.TaggedError<SpecError>()('spec-error', {
    detail: Schema.String,
}) {}

export class Spec extends Context.Service<
    Spec,
    {
        readonly draft: (item: WorkItem) => SpecDraft
        readonly revise: (item: WorkItem, feedback: string) => SpecDraft
        readonly check: (item: WorkItem) => string
        readonly problems: (item: WorkItem, output: CheckOutput) => Effect.Effect<readonly SpecProblem[], SpecError>
        readonly repairPrompt: (item: WorkItem, problems: readonly SpecProblem[]) => string
        readonly implementation: (id: string) => SpecImplementation
        readonly conformance: (id: string) => SpecConformance
        readonly archive: (id: string) => SpecArchive
        readonly scenarios: (id: string) => SpecScenarios
    }
>()('@loopfab/contracts/Spec') {}

export const PROBLEM_LIMIT = 50
export const PROBLEM_MESSAGE_LIMIT = 500

const shorten = (text: string) =>
    text.length > PROBLEM_MESSAGE_LIMIT ? `${text.slice(0, PROBLEM_MESSAGE_LIMIT - 1)}…` : text

export const listProblems = (problems: readonly SpecProblem[]): string => {
    const lines = problems
        .slice(0, PROBLEM_LIMIT)
        .map((problem) => `- ${problem.path === undefined ? '' : `${problem.path}: `}${shorten(problem.message)}`)
    const omitted = problems.length - PROBLEM_LIMIT

    return omitted > 0 ? [...lines, `- … ${omitted} more not shown`].join('\n') : lines.join('\n')
}
