import type { ArchiveOutcome } from '@loopfab/archive'
import type { BuildCandidate, BuildOutcome, StageFailure } from '@loopfab/build'
import { blockingFindings } from '@loopfab/spec'
import type { SpecOutcome } from '@loopfab/spec'

import { describeReview } from './review.ts'
import type { StepRun, WorkflowResult } from './workflow-run.ts'

export type RunResult =
    | { readonly _tag: 'finished'; readonly outcome: BuildOutcome }
    | { readonly _tag: 'failed'; readonly failure: StageFailure }

export type SpecResult =
    | { readonly _tag: 'finished'; readonly outcome: SpecOutcome }
    | { readonly _tag: 'failed'; readonly failure: StageFailure }

export type SpecQuestion = Extract<SpecOutcome, { readonly _tag: 'questions' }>['questions'][number]

type SpecProblem = Extract<SpecOutcome, { readonly _tag: 'check-failed' }>['problems'][number]

export const exitCode = (result: RunResult | SpecResult): number => {
    if (result._tag === 'failed') {
        return 1
    }

    switch (result.outcome._tag) {
        case 'published': {
            return 0
        }

        case 'quota': {
            return 3
        }

        case 'questions': {
            return 5
        }

        default: {
            return 4
        }
    }
}

export const failureDetails = (stage: string, failure: StageFailure): string[] => [
    `${stage} failed during ${failure.phase} (${failure.operation})`,
    ...(failure.exitCode === undefined ? [] : [`exit code: ${failure.exitCode}`]),
    ...(failure.detail === undefined ? [] : [failure.detail]),
]

export const summary = (result: RunResult): string => {
    if (result._tag === 'failed') {
        const { phase, operation } = result.failure

        return `build failed during ${phase} (${operation})`
    }

    return describeOutcome(result.outcome)
}

export const candidateLines = (candidates: readonly BuildCandidate[], isPublished: boolean): string[] => {
    const last = candidates.at(-1)

    if (last === undefined) {
        return []
    }

    return [
        ...(last.changedTests.length === 0
            ? []
            : ['changed existing tests:', ...last.changedTests.map((path) => `- ${path}`)]),
        ...(isPublished ? [] : [`candidate: ${last.ref}`]),
    ]
}

const repairSuffix = (repairs: number) =>
    repairs > 0 ? ` after ${repairs} ${repairs === 1 ? 'repair' : 'repairs'}` : ''

export const describeOutcome = (outcome: BuildOutcome): string => {
    const repairs = 'check' in outcome ? outcome.checks.length - 1 : outcome.checks.length

    return `${disposition(outcome)}${repairSuffix(repairs)}`
}

const disposition = (outcome: BuildOutcome) => {
    switch (outcome._tag) {
        case 'published': {
            return `published ${outcome.branch} at ${outcome.commit}`
        }

        case 'agent-error': {
            return `agent-error: ${outcome.reason}`
        }

        case 'gate-changed': {
            return `gate-changed: ${outcome.path}`
        }

        case 'check-failed':

        case 'branch-conflict': {
            const check =
                outcome.check._tag === 'exited'
                    ? `check exited ${outcome.check.exitCode}`
                    : `check timed out after ${outcome.check.timeoutMs} ms`

            return `${outcome._tag}: ${check}`
        }

        default: {
            return outcome._tag
        }
    }
}

export const describeSpecOutcome = (outcome: SpecOutcome): string =>
    `${specDisposition(outcome)}${repairSuffix(Math.max(0, outcome.checks.length - 1))}`

const specDisposition = (outcome: SpecOutcome) => {
    switch (outcome._tag) {
        case 'published': {
            return `published ${outcome.branch} at ${outcome.commit}`
        }

        case 'agent-error': {
            return `agent-error: ${outcome.reason}`
        }

        case 'questions': {
            return `questions: ${outcome.questions.length} pending`
        }

        case 'check-failed': {
            return `check-failed: ${outcome.problems.length} ${outcome.problems.length === 1 ? 'problem' : 'problems'}`
        }

        case 'review-failed': {
            return outcome.reason === undefined ? outcome._tag : `review-failed: ${outcome.reason}`
        }

        default: {
            return outcome._tag
        }
    }
}

export const findingLines = (run: Parameters<typeof blockingFindings>[0]): string[] => {
    const findings = blockingFindings(run)

    if (findings.length === 0) {
        return []
    }

    return [
        'blocking findings on the current candidate:',
        ...findings.flatMap(({ severity, sources, location, message, scopeQuestion }) => [
            `- [${severity}; ${sources.join(', ')}] ${location}: ${message}`,
            ...(scopeQuestion === undefined ? [] : [`  scope question: ${scopeQuestion}`]),
        ]),
    ]
}

export const planningLines = (planning: SpecOutcome['planning']): string[] =>
    planning === undefined
        ? []
        : [
              `planning phase: ${planning.phase}`,
              ...(planning.brief === undefined ? [] : [`planning brief:\n${planning.brief}`]),
          ]

export const questionLines = (questions: readonly SpecQuestion[]): string[] =>
    questions.flatMap((question, index) => [
        `${index + 1}. ${question.question}`,
        ...(question.context === undefined ? [] : [`   context: ${question.context}`]),
        ...(question.options === undefined ? [] : [`   options: ${question.options.join(' | ')}`]),
    ])

export const problemLines = (problems: readonly SpecProblem[]): string[] =>
    problems.map(({ path, message }) => `- ${path === undefined ? '' : `${path}: `}${message}`)

export const formatAnswers = (questions: readonly SpecQuestion[], replies: readonly string[]): string =>
    questions
        .map((question, index) => `${index + 1}. ${question.question}\nAnswer: ${replies[index] ?? ''}`)
        .join('\n\n')

const ARCHIVE_OUTPUT_LINES = 20

const describeArchiveOutcome = (outcome: ArchiveOutcome): string => {
    switch (outcome._tag) {
        case 'archived': {
            return `archived ${outcome.branch} at ${outcome.commit}`
        }

        case 'skipped': {
            return 'skipped: the build has no change folder to archive'
        }

        case 'archive-failed': {
            return outcome.check._tag === 'exited'
                ? `archive-failed: the archive command exited ${outcome.check.exitCode}`
                : `archive-failed: the archive command timed out after ${outcome.check.timeoutMs} ms`
        }

        case 'invalid-candidate': {
            return outcome.path === undefined ? 'invalid-candidate' : `invalid-candidate: ${outcome.path}`
        }

        case 'branch-conflict': {
            return 'branch-conflict: the build branch moved'
        }
    }
}

export const archiveOutputLines = (outcome: ArchiveOutcome): string[] =>
    outcome._tag === 'archive-failed'
        ? [outcome.check.stderr, outcome.check.stdout]
              .join('\n')
              .trim()
              .split('\n')
              .filter((line) => line !== '')
              .slice(-ARCHIVE_OUTPUT_LINES)
              .map((line) => `  ${line}`)
        : []

const describeRun = (run: StepRun): string => {
    switch (run.stage) {
        case 'build': {
            return describeOutcome(run.outcome)
        }

        case 'spec': {
            return describeSpecOutcome(run.outcome)
        }

        case 'approval': {
            return `${run.outcome._tag} ${run.outcome.branch} at ${run.outcome.commit}`
        }

        case 'archive': {
            return describeArchiveOutcome(run.outcome)
        }

        case 'review': {
            return describeReview(run.outcome)
        }
    }
}

export const describeStepRun = (run: StepRun): string => `step ${run.step} (${run.stage}): ${describeRun(run)}`

export const workflowExitCode = (result: WorkflowResult): number => {
    switch (result._tag) {
        case 'failed': {
            return 1
        }

        case 'paused': {
            return result.last.outcome._tag === 'questions' ? 5 : 3
        }

        case 'awaiting-approval': {
            return 6
        }

        case 'ended': {
            return result.end === 'done' ? 0 : 4
        }
    }
}
