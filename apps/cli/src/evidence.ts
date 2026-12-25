import { loadReviewRun } from '@loopfab/review'
import { makeGitRunState } from '@loopfab/state-gitref'
import { loadVerify } from '@loopfab/verify'
import { Effect, Option } from 'effect'

import { git } from './git.ts'
import { describeReview, reviewResultLines } from './review.ts'
import { UnknownRun, repositoryOf, unreadable } from './status.ts'
import { verifyEvidenceLines } from './verify.ts'
import { WORKFLOW_NAMESPACE, describeStepRecord, loadWorkflowRun } from './workflow-run.ts'
import type { StepRecord } from './workflow-run.ts'

const latestStep = (steps: readonly StepRecord[], stage: StepRecord['stage']) =>
    steps.findLast((step) => step.stage === stage && step.namespace !== undefined)

const latestCommit = (steps: readonly StepRecord[]) =>
    steps.findLast((step) => (step.stage === 'build' || step.stage === 'archive') && step.commit !== undefined)

const countOf = (steps: readonly StepRecord[], isCounted: (step: StepRecord) => boolean) =>
    steps.filter((step) => isCounted(step)).length

const changeSize = Effect.fnUntraced(function* (repository: string, base: string, commit: string | undefined) {
    if (commit === undefined) {
        return 'change: no build commit yet'
    }

    const result = yield* git(repository, ['diff', '--shortstat', base, commit])

    if (result.code !== 0) {
        return 'change: unknown'
    }

    const size = result.stdout.trim()

    return `change: ${size === '' ? 'no changes' : size}`
})

export const outsideCommits = Effect.fnUntraced(function* (repository: string, branch: string, commit: string) {
    const tip = yield* git(repository, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^0`])

    if (tip.code !== 0) {
        return 'outside commits: branch missing'
    }

    const ancestor = yield* git(repository, ['merge-base', '--is-ancestor', commit, tip.stdout.trim()])

    if (ancestor.code !== 0) {
        return 'outside commits: branch rewritten'
    }

    const count = yield* git(repository, ['rev-list', '--count', `${commit}..${tip.stdout.trim()}`])

    return `outside commits: ${count.code === 0 ? count.stdout.trim() : 'unknown'}`
})

const loopLines = (steps: readonly StepRecord[]) => {
    const builds = countOf(steps, (step) => step.stage === 'build')
    const verifies = steps.filter((step) => step.stage === 'verify')
    const reviews = steps.filter((step) => step.stage === 'review')
    const scripts = steps.filter((step) => step.stage === 'script')

    return [
        ...steps.map((step, index) => `${index + 1}. ${step.step} (${step.stage}) ${describeStepRecord(step)}`),
        '',
        `builds: ${builds} (${Math.max(builds - 1, 0)} after feedback)`,
        `verify runs: ${verifies.length} (${countOf(verifies, (step) => step.outcome === 'failed')} failed)`,
        `review runs: ${reviews.length} (${countOf(reviews, (step) => step.outcome === 'findings')} with findings)`,
        ...(scripts.length === 0
            ? []
            : [`script runs: ${scripts.length} (${countOf(scripts, (step) => step.outcome === 'failed')} failed)`]),
        `approvals: ${countOf(steps, (step) => step.stage === 'approval' && step.outcome === 'approved')} approved, ${countOf(steps, (step) => step.stage === 'approval' && step.outcome === 'rejected')} rejected`,
        `branch conflicts: ${countOf(steps, (step) => step.outcome === 'branch-conflict')}`,
    ]
}

const scenarioLines = Effect.fnUntraced(function* (repository: string, id: string, step: StepRecord | undefined) {
    if (step?.namespace === undefined) {
        return ['no verify step']
    }

    const run = yield* loadVerify(id).pipe(Effect.provide(makeGitRunState(repository, step.namespace)))

    return Option.match(run, { onNone: () => ['no verify record'], onSome: verifyEvidenceLines })
})

const reviewLines = Effect.fnUntraced(function* (repository: string, id: string, step: StepRecord | undefined) {
    if (step?.namespace === undefined) {
        return ['no review step']
    }

    const run = yield* loadReviewRun(id).pipe(Effect.provide(makeGitRunState(repository, step.namespace)))

    return Option.match(run, {
        onNone: () => ['no review record'],
        onSome: (recorded) =>
            recorded.status === 'running'
                ? ['outcome: in progress']
                : [`outcome: ${describeReview(recorded.outcome)}`, ...reviewResultLines(recorded.outcome)],
    })
})

export const showEvidence = Effect.fn('cli.evidence')(function* (cwd: string, id: string) {
    const repository = yield* repositoryOf(cwd)
    const found = yield* loadWorkflowRun(id).pipe(
        Effect.mapError(unreadable),
        Effect.provide(makeGitRunState(repository, WORKFLOW_NAMESPACE)),
    )

    if (Option.isNone(found)) {
        return yield* new UnknownRun({ id })
    }

    const { record, status } = found.value
    const built = latestCommit(record.steps)
    const scenarios = yield* scenarioLines(repository, id, latestStep(record.steps, 'verify')).pipe(
        Effect.mapError(unreadable),
    )
    const review = yield* reviewLines(repository, id, latestStep(record.steps, 'review')).pipe(
        Effect.mapError(unreadable),
    )

    return [
        `# Evidence for ${id}`,
        '',
        `workflow: ${record.workflow}`,
        `status: ${status}`,
        ...(record.end === undefined ? [] : [`end: ${record.end}`]),
        `base: ${record.base}`,
        ...(built === undefined ? [] : [`build: ${built.branch ?? `loopfab/build/${id}`} ${built.commit}`]),
        yield* changeSize(repository, record.base, built?.commit),
        ...(built?.commit === undefined
            ? []
            : [yield* outsideCommits(repository, built.branch ?? `loopfab/build/${id}`, built.commit)]),
        '',
        '## Scenarios',
        '',
        ...scenarios,
        '',
        '## Review',
        '',
        ...review,
        '',
        '## Loop',
        '',
        ...loopLines(record.steps),
    ]
})
