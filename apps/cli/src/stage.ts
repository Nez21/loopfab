import { loadRun as loadBuildRun } from '@loopfab/build'
import type { RecordedRun as BuildRun, CheckResult, StageFailure } from '@loopfab/build'
import type { RunState, RunStatus } from '@loopfab/contracts'
import { loadRun as loadSpecRun } from '@loopfab/spec'
import type { RecordedRun as SpecRun } from '@loopfab/spec'
import { Effect, Option } from 'effect'

import {
    candidateLines,
    describeOutcome,
    describeSpecOutcome,
    findingLines,
    planningLines,
    questionLines,
} from './summary.ts'

export type StageName = 'spec' | 'build'

export interface Recorded {
    readonly status: RunStatus
    readonly base: string
    readonly issue: string
    readonly outcome: Option.Option<string>
    readonly finalReview?: boolean
}

export interface Stage {
    readonly name: StageName
    readonly load: (id: string) => Effect.Effect<Option.Option<Recorded>, StageFailure, RunState>
    readonly show: (id: string, namespace?: string) => Effect.Effect<Option.Option<string[]>, StageFailure, RunState>
}

export const branchOf = (stage: StageName, id: string) => `loopfab/${stage}/${id}`

export const runReferenceOf = (stage: string, id: string) => `refs/loopfab/runs/${stage}/${id}`

const describeCheck = (check: CheckResult) =>
    check._tag === 'exited' ? `exited ${check.exitCode}` : `timed out after ${check.timeoutMs} ms`

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

const header = (stage: StageName, run: BuildRun | SpecRun, outcome: Option.Option<string>) => [
    `run: ${run.id}`,
    `stage: ${stage}`,
    `status: ${run.status}`,
    `base: ${run.base}`,
    `checkpoint: ${Option.getOrElse(run.checkpoint, () => 'none')}`,
    `outcome: ${Option.getOrElse(outcome, () => 'in progress')}`,
]

const footer = (namespace: string, run: BuildRun | SpecRun) => {
    const reference = runReferenceOf(namespace, run.id)

    return [
        `history: git log ${reference}`,
        ...(run.checks.length === 0 ? [] : [`check output: git show ${reference}:files/checks/<n>.stdout`]),
    ]
}

const buildOutcome = (run: BuildRun) => Option.map(run.outcome, describeOutcome)

const specOutcome = (run: SpecRun) => Option.map(run.outcome, describeSpecOutcome)

const reviewLines = (run: SpecRun): string[] => {
    const lines = [`final review: ${run.finalReview ? 'requested' : 'not requested'}`]

    const { reviewCandidate, reviewStages, reviews } = run

    if (reviewCandidate === undefined && reviews.length === 0) {
        return lines
    }

    const candidates = new Map<string, Map<string, SpecRun['reviews'][number]['result']>>()

    for (const { tree, reviewer, result } of reviews) {
        const reports = candidates.get(tree) ?? new Map()
        reports.set(reviewer, result)
        candidates.set(tree, reports)
    }

    if (reviewCandidate !== undefined && !candidates.has(reviewCandidate)) {
        candidates.set(reviewCandidate, new Map())
    }

    lines.push(`review candidate: ${reviewCandidate ?? 'none'}`)

    for (const [tree, reports] of candidates) {
        const isCurrent = tree === reviewCandidate
        const unattempted = isCurrent ? 'pending' : 'not attempted'
        lines.push(`review candidate ${tree} (${isCurrent ? 'current' : 'previous'}):`)

        for (const { name, assignments } of reviewStages) {
            const completed = assignments.filter((id) => reports.get(id)?._tag === 'complete').length
            lines.push(`  ${name}: ${completed}/${assignments.length} complete`)

            for (const id of assignments) {
                const result = reports.get(id)

                if (result?._tag === 'complete') {
                    lines.push(`    ${id}: complete (${plural(result.findings.length, 'finding')})`)

                    if (result.proposed !== undefined) {
                        lines.push(`      Proposed: ${result.proposed}`)
                    }

                    if (result.existingSystem !== undefined) {
                        lines.push(`      Existing system: ${result.existingSystem}`)
                    }

                    if (result.falseCompromise !== undefined) {
                        lines.push(`      False compromise: ${result.falseCompromise}`)
                    }
                } else {
                    const status = result === undefined ? unattempted : 'incomplete'
                    lines.push(`    ${id}: ${status}`)
                }
            }
        }
    }

    return [...lines, ...findingLines(run)]
}

const recorded = (run: BuildRun | SpecRun, outcome: Option.Option<string>): Recorded => ({
    status: run.status,
    base: run.base,
    issue: run.issue,
    outcome,
})

const buildStage: Stage = {
    name: 'build',
    load: (id) => loadBuildRun(id).pipe(Effect.map(Option.map((run) => recorded(run, buildOutcome(run))))),
    show: (id, namespace = 'build') =>
        loadBuildRun(id).pipe(
            Effect.map(
                Option.map((run) => [
                    ...header('build', run, buildOutcome(run)),
                    ...run.checks.map((check, index) => `check ${index + 1}: ${describeCheck(check)}`),
                    ...candidateLines(
                        run.candidates,
                        Option.exists(run.outcome, (outcome) => outcome._tag === 'published'),
                    ),
                    ...footer(namespace, run),
                ]),
            ),
        ),
}

const specStage: Stage = {
    name: 'spec',
    load: (id) =>
        loadSpecRun(id).pipe(
            Effect.map(Option.map((run) => ({ ...recorded(run, specOutcome(run)), finalReview: run.finalReview }))),
        ),
    show: (id, namespace = 'spec') =>
        loadSpecRun(id).pipe(
            Effect.map(
                Option.map((run) => [
                    ...header('spec', run, specOutcome(run)),
                    ...run.checks.map(
                        (check, index) =>
                            `check ${index + 1}: ${describeCheck(check)}, ${plural(check.problems.length, 'problem')}`,
                    ),
                    ...planningLines(run.planning, 'spec'),
                    ...reviewLines(run),
                    ...Option.match(run.interview.pending, {
                        onNone: () => [],
                        onSome: (questions) => ['pending questions:', ...questionLines(questions, 'spec')],
                    }),
                    ...footer(namespace, run),
                ]),
            ),
        ),
}

export const STAGES = { spec: specStage, build: buildStage } as const
