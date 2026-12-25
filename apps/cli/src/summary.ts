import type { ArchiveOutcome } from '@loopfab/archive'
import type { BuildCandidate, BuildOutcome, CheckResult, StageFailure } from '@loopfab/build'
import type { ScriptOutcome } from '@loopfab/script'
import { blockingFindings } from '@loopfab/spec'
import type { SpecOutcome } from '@loopfab/spec'

import type { Protect } from './output.ts'
import { describeReview } from './review.ts'
import { describeVerify } from './verify.ts'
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

export const failureDetails = (stage: string, failure: StageFailure, protect: Protect): string[] => [
    `${stage} failed during ${failure.phase} (${failure.operation})`,
    ...(failure.exitCode === undefined ? [] : [`exit code: ${failure.exitCode}`]),
    ...(failure.detail === undefined ? [] : [labelLines(protect(failure.detail), stage)]),
]

const identity: Protect = (text) => text

export const summary = (result: RunResult, protect: Protect = identity): string => {
    if (result._tag === 'failed') {
        const { phase, operation } = result.failure

        return `build failed during ${phase} (${operation})`
    }

    return describeOutcome(result.outcome, protect)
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
        ...(last.dependencyFiles.length === 0
            ? []
            : ['changed dependency files:', ...last.dependencyFiles.map((path) => `- ${path}`)]),
        ...(isPublished ? [] : [`candidate: ${last.ref}`]),
    ]
}

const repairSuffix = (repairs: number) =>
    repairs > 0 ? ` after ${repairs} ${repairs === 1 ? 'repair' : 'repairs'}` : ''

export const describeOutcome = (outcome: BuildOutcome, protect: Protect = identity): string => {
    const repairs = 'check' in outcome ? outcome.checks.length - 1 : outcome.checks.length

    return `${disposition(outcome, protect)}${repairSuffix(repairs)}`
}

const NETWORK_HINT = 'the agent VM could not reach the model endpoint; a private endpoint needs --dns or LOOPFAB_DNS'

const agentFailure = (reason: string) =>
    reason === 'network' ? `agent-error: network (${NETWORK_HINT})` : `agent-error: ${reason}`

const disposition = (outcome: BuildOutcome, protect: Protect) => {
    switch (outcome._tag) {
        case 'published': {
            return `published ${protect(outcome.branch)} at ${protect(outcome.commit)}`
        }

        case 'agent-error': {
            return agentFailure(outcome.reason)
        }

        case 'gate-changed': {
            return `gate-changed: ${protect(outcome.path)}`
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

export const describeSpecOutcome = (outcome: SpecOutcome, protect: Protect = identity): string =>
    `${specDisposition(outcome, protect)}${repairSuffix(Math.max(0, outcome.checks.length - 1))}`

const specDisposition = (outcome: SpecOutcome, protect: Protect) => {
    switch (outcome._tag) {
        case 'published': {
            return `published ${protect(outcome.branch)} at ${protect(outcome.commit)}`
        }

        case 'agent-error': {
            return agentFailure(outcome.reason)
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

export const labelLines = (text: string, source: string): string =>
    text
        .split('\n')
        .map((line) => `[${source}] ${line}`)
        .join('\n')

export const planningLines = (planning: SpecOutcome['planning'], source: string): string[] =>
    planning === undefined
        ? []
        : [
              `planning phase: ${planning.phase}`,
              ...(planning.brief === undefined ? [] : [`planning brief:\n${labelLines(planning.brief, source)}`]),
          ]

export const questionLines = (questions: readonly SpecQuestion[], source: string): string[] =>
    questions.flatMap((question, index) =>
        [
            `${index + 1}. ${question.question}`,
            ...(question.context === undefined ? [] : [`   context: ${question.context}`]),
            ...(question.options === undefined ? [] : [`   options: ${question.options.join(' | ')}`]),
        ].map((line) => labelLines(line, source)),
    )

export const problemLines = (problems: readonly SpecProblem[]): string[] =>
    problems.map(({ path, message }) => `- ${path === undefined ? '' : `${path}: `}${message}`)

export const formatAnswers = (questions: readonly SpecQuestion[], replies: readonly string[]): string =>
    questions
        .map((question, index) => `${index + 1}. ${question.question}\nAnswer: ${replies[index] ?? ''}`)
        .join('\n\n')

const OUTPUT_LINES = 20

export const describeFailedCommand = (check: CheckResult) =>
    check._tag === 'exited' ? `exited ${check.exitCode}` : `timed out after ${check.timeoutMs} ms`

const describeArchiveOutcome = (outcome: ArchiveOutcome, protect: Protect): string => {
    switch (outcome._tag) {
        case 'archived': {
            const merged = [
                ...(outcome.tests > 0 ? [`; merged ${outcome.tests} acceptance test file(s)`] : []),
                ...(outcome.removed > 0 ? [`; removed ${outcome.removed} acceptance test file(s)`] : []),
            ].join('')

            return `archived ${protect(outcome.branch)} at ${protect(outcome.commit)}${merged}`
        }

        case 'skipped': {
            return 'skipped: the build has no change folder to archive'
        }

        case 'archive-failed': {
            return `archive-failed: the archive command ${describeFailedCommand(outcome.check)}`
        }

        case 'invalid-candidate': {
            return outcome.path === undefined ? 'invalid-candidate' : `invalid-candidate: ${protect(outcome.path)}`
        }

        case 'branch-conflict': {
            return 'branch-conflict: the build branch moved'
        }
    }
}

const describeScriptOutcome = (outcome: ScriptOutcome, protect: Protect) =>
    outcome._tag === 'passed'
        ? 'passed'
        : `failed: ${describeFailedCommand(outcome.check)}: ${protect(outcome.command.trim().split('\n', 1)[0]!)}`

export const failedOutputLines = (outcome: ArchiveOutcome | ScriptOutcome): string[] =>
    outcome._tag === 'archive-failed' || outcome._tag === 'failed'
        ? [outcome.check.stderr, outcome.check.stdout]
              .join('\n')
              .trim()
              .split('\n')
              .filter((line) => line !== '')
              .slice(-OUTPUT_LINES)
              .map((line) => `  ${line}`)
        : []

const describeRun = (run: StepRun, protect: Protect): string => {
    switch (run.stage) {
        case 'build': {
            return describeOutcome(run.outcome, protect)
        }

        case 'spec': {
            return describeSpecOutcome(run.outcome, protect)
        }

        case 'approval': {
            return `${run.outcome._tag} ${protect(run.outcome.branch)} at ${protect(run.outcome.commit)}`
        }

        case 'archive': {
            return describeArchiveOutcome(run.outcome, protect)
        }

        case 'script': {
            return describeScriptOutcome(run.outcome, protect)
        }

        case 'review': {
            return describeReview(run.outcome)
        }

        case 'verify': {
            return describeVerify(run.outcome)
        }
    }
}

export const describeStepRun = (run: StepRun, protect: Protect = identity): string =>
    `step ${protect(run.step)} (${run.stage}): ${describeRun(run, protect)}`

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
