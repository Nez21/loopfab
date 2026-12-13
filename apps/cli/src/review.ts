import type { StageFailure } from '@loopfab/build'
import { Spec, WorkItemId } from '@loopfab/contracts'
import type { RunState } from '@loopfab/contracts'
import { DEFAULT_MAX_FILE_LINES, planReview } from '@loopfab/review'
import type {
    Conformance,
    ConformanceFinding,
    DroppedFinding,
    Effort,
    EffortMode,
    FileDecision,
    Finding,
    ReviewInput,
    ReviewOutcome,
    ReviewPlan,
    ReviewRefused,
    ResolvedCluster,
    ReviewRun,
    SelectionSettings,
} from '@loopfab/review'
import type { Sandbox } from '@loopfab/sandbox'
import { makeOpenSpec } from '@loopfab/spec-egm-openspec'
import { makeGitRunState } from '@loopfab/state-gitref'
import { Cause, Effect, Option, Schema } from 'effect'

import { agentAccess } from './agent.ts'
import { loadConfig } from './config.ts'
import type { RepositoryConfig } from './config.ts'
import { Refused } from './errors.ts'
import { git } from './git.ts'
import { runStage } from './lifecycle.ts'
import type { Protect } from './output.ts'
import { checkHost, checkSandbox, refuse, repositoryOf } from './preflight.ts'
import type { ReviewRequest } from './request.ts'
import { effortOf, reviewSettings } from './settings.ts'
import { STAGES, branchOf, runReferenceOf } from './stage.ts'
import { labelLines } from './summary.ts'

const isWorkItemId = (id: string) => Schema.is(WorkItemId)(id)

export const selectionOf = (config: RepositoryConfig): SelectionSettings => ({
    include: config.review?.include ?? [],
    exclude: config.review?.exclude ?? [],
    maxFileLines: config.review?.maxFileLines ?? DEFAULT_MAX_FILE_LINES,
})

const listOf = (items: readonly string[]) => (items.length === 0 ? 'none' : items.join(', '))

const skipReason = (decision: Extract<FileDecision, { _tag: 'skipped' }>, maxFileLines: number) =>
    decision.reason === 'too-large'
        ? `too-large (${decision.file.lines} changed line(s), limit ${maxFileLines})`
        : decision.reason

const describeFile = (decision: FileDecision, maxFileLines: number, protect: Protect) => {
    const { file } = decision
    const renamed = file.previousPath === undefined ? '' : ` (renamed from ${protect(file.previousPath)})`

    return decision._tag === 'reviewed'
        ? `  review ${protect(file.path)}${renamed}: ${file.lines} changed line(s), rules: ${listOf(decision.rules.map((rule) => protect(rule)))}`
        : `  skip   ${protect(file.path)}${renamed}: ${skipReason(decision, maxFileLines)}`
}

const effortLine = ({ tier, lines, files, areas, signals, forced }: Effort) =>
    `effort: ${tier}${forced ? ' (forced)' : ''}, ${lines} changed line(s), ${files} file(s), ${areas} area(s), signals: ${listOf(signals)}`

const planLines = (id: string, plan: ReviewPlan, maxFileLines: number, protect: Protect): string[] => {
    const reviewed = plan.files.filter((decision) => decision._tag === 'reviewed').length

    return [
        `review: ${protect(id)}`,
        `base: ${protect(plan.base)}`,
        `head: ${protect(plan.head)}`,
        `rules: ${listOf(plan.rules.map((rule) => protect(rule.id) + (rule.tags.length === 0 ? '' : ` [${rule.tags.join(', ')}]`)))}`,
        `files: ${reviewed} reviewed, ${plan.files.length - reviewed} skipped`,
        ...plan.files.map((decision) => describeFile(decision, maxFileLines, protect)),
        effortLine(plan.effort),
        `groups: ${plan.groups.length}`,
        ...plan.groups.flatMap((group, index) => [
            `  group ${index + 1}: ${group.files.length} file(s), ${group.lines} changed line(s), rules: ${listOf(group.rules.map((rule) => protect(rule)))}`,
            ...group.files.map((path) => `    ${protect(path)}`),
        ]),
    ]
}

const unreadable = (failure: { readonly operation: string; readonly detail?: string | undefined }) =>
    new Refused({ reason: `cannot plan the review: ${failure.detail ?? failure.operation}` })

const reviewScope = Effect.fnUntraced(function* (cwd: string, id: string) {
    if (!isWorkItemId(id)) {
        return yield* refuse(`${id} is not a valid work item id`)
    }

    const repository = yield* repositoryOf(cwd)
    const recorded = yield* STAGES.build
        .load(id)
        .pipe(Effect.mapError(unreadable), Effect.provide(makeGitRunState(repository, 'build')))

    if (Option.isNone(recorded)) {
        return yield* refuse(`no build run recorded for ${id}`)
    }

    const branch = branchOf('build', id)
    const head = yield* git(repository, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + branch + '^{commit}'])

    if (head.code !== 0) {
        return yield* refuse(`${id} has no published build: ${branch} does not exist`)
    }

    const config = yield* loadConfig(repository, recorded.value.base)

    return { repository, base: recorded.value.base, head: head.stdout.trim(), config, selection: selectionOf(config) }
})

const refusedPlan = <A, R>(effect: Effect.Effect<A, ReviewRefused | StageFailure, R>) =>
    effect.pipe(
        Effect.catchTags({
            ReviewRefused: (refused) => refuse(refused.reason),
            StageFailure: (failure) => Effect.fail(unreadable(failure)),
        }),
    )

export const reviewPreview = Effect.fn('cli.review-preview')(function* (
    cwd: string,
    id: string,
    effort: Option.Option<EffortMode> = Option.none(),
) {
    const { repository, base, head, selection, config } = yield* reviewScope(cwd, id)
    const spec = yield* Spec.pipe(Effect.provide(makeOpenSpec()))
    const plan = yield* refusedPlan(
        planReview({
            repository,
            base,
            head,
            selection,
            effort: effortOf(effort, config),
            specDirectory: spec.conformance(id).directory,
        }),
    )

    return {
        lines: (protect: Protect = identity) => planLines(id, plan, selection.maxFileLines, protect),
        plan: {
            base: plan.base,
            head: plan.head,
            rules: plan.rules.map(({ id }) => id),
            files: plan.files,
            groups: plan.groups,
            effort: plan.effort,
        },
    }
})

export const previewReview = (cwd: string, id: string, effort: Option.Option<EffortMode> = Option.none()) =>
    reviewPreview(cwd, id, effort).pipe(Effect.map(({ lines }) => lines()))

export type Review = (
    input: ReviewInput,
) => Effect.Effect<ReviewOutcome, StageFailure | ReviewRefused, Sandbox | RunState>

interface ReviewResult {
    readonly id: string
    readonly outcome: ReviewOutcome
}

export const reviewWork = Effect.fn('cli.review')(function* (request: ReviewRequest, review: Review) {
    const access = yield* checkHost(request)
    const scope = yield* reviewScope(request.cwd, request.id)
    const settings = yield* reviewSettings(request, scope.config)
    yield* checkSandbox

    const spec = yield* Spec.pipe(Effect.provide(makeOpenSpec()))
    const outcome = yield* runStage(
        review({
            repository: scope.repository,
            id: request.id,
            base: scope.base,
            head: scope.head,
            selection: scope.selection,
            rounds: settings.rounds,
            effort: settings.effort,
            conformance: Option.some(spec.conformance(request.id)),
            ...agentAccess(request, settings.agent, access),
        }),
        { workItem: request.id, stage: 'review', step: 'review' },
        (outcome) => outcome._tag,
        (cause) => {
            if (Cause.hasInterruptsOnly(cause)) {
                return { outcome: 'interrupted' }
            }

            const error = Cause.findErrorOption(cause)

            return {
                outcome: Option.exists(error, (failure) => failure._tag === 'ReviewRefused') ? 'refused' : 'failed',
            }
        },
    ).pipe(
        Effect.catchTag('ReviewRefused', (refused) => refuse(refused.reason)),
        Effect.provide(makeGitRunState(scope.repository, 'review')),
    )

    return { id: request.id, outcome } satisfies ReviewResult
})

const lineRange = (finding: Pick<Finding, 'startLine' | 'endLine'>) =>
    finding.startLine === finding.endLine ? `${finding.startLine}` : `${finding.startLine}-${finding.endLine}`

const indented = (text: string) => text.split('\n').map((line) => `    ${line}`)

const confidenceLabel = (finding: Finding) =>
    finding.confidence === undefined || finding.confidence === 'high' ? '' : `, ${finding.confidence} confidence`

const reviewFindingLines = (findings: readonly Finding[], protect: Protect): string[] =>
    findings.flatMap((finding) => [
        `- [${finding.severity} ${finding.category}${confidenceLabel(finding)}] ${protect(finding.path)}:${lineRange(finding)}: ${protect(finding.message)}`,
        ...(finding.rule === undefined ? [] : [`  rule: ${protect(finding.rule.id)}`]),
        ...(finding.suggestion === undefined ? [] : ['  suggestion:', ...indented(protect(finding.suggestion))]),
    ])

const conformanceFindingLines = (findings: readonly ConformanceFinding[], protect: Protect): string[] =>
    findings.flatMap((finding) => [
        `- [${finding.severity} ${finding.dimension}] ${protect(finding.requirement)}: ${protect(finding.message)}`,
        ...(finding.path === undefined
            ? []
            : [
                  `  at: ${protect(finding.path)}` +
                      (finding.startLine === undefined || finding.endLine === undefined
                          ? ''
                          : `:${lineRange({ startLine: finding.startLine, endLine: finding.endLine })}`),
              ]),
        ...(finding.suggestion === undefined ? [] : ['  suggestion:', ...indented(protect(finding.suggestion))]),
    ])

const conformanceLines = (conformance: Conformance | undefined, protect: Protect): string[] =>
    conformance === undefined || conformance.findings.length === 0
        ? []
        : ['conformance:', ...conformanceFindingLines(conformance.findings, protect)]

const clusterLines = (cluster: ResolvedCluster, protect: Protect): string[] => [
    `- [${cluster.severity}] ${protect(cluster.title)} (${cluster.findings.length + cluster.conformance.length} finding(s))`,
    `  cause: ${protect(cluster.cause)}`,
    `  fix: ${protect(cluster.fix)}`,
    ...(cluster.specConflict ? ['  conflicts with the spec change'] : []),
    ...[...reviewFindingLines(cluster.findings, protect), ...conformanceFindingLines(cluster.conformance, protect)].map(
        (line) => `    ${line}`,
    ),
]

const identity: Protect = (text) => text

export const reviewResultLines = (outcome: ReviewOutcome, protect: Protect = identity): string[] =>
    outcome.clusters === undefined || outcome.clusters.length === 0
        ? [...reviewFindingLines(outcome.findings, protect), ...conformanceLines(outcome.conformance, protect)]
        : ['clusters:', ...outcome.clusters.flatMap((cluster) => clusterLines(cluster, protect))]

const aggregationLines = (outcome: ReviewOutcome): string[] =>
    outcome.aggregation?.status === 'skipped'
        ? [`aggregation skipped (${outcome.aggregation.reason ?? 'unknown'}): findings are listed one by one`]
        : []

const judgeLines = (outcome: ReviewOutcome, protect: Protect): string[] => {
    const { judge } = outcome

    if (judge?.status === 'skipped') {
        return [`judge skipped (${judge.reason ?? 'unknown'}): findings were not checked or clustered`]
    }

    return judge?.verdict === undefined
        ? []
        : [
              `verdict: ${judge.verdict}`,
              ...indented(protect(judge.explanation ?? '')).filter((line) => line.trim() !== ''),
          ]
}

const groupName = (group: ReviewOutcome['groups'][number], index: number) =>
    group.lens === undefined ? `group ${index + 1}` : `lens ${group.lens}`

const findingCount = (outcome: ReviewOutcome) =>
    `${outcome.findings.length + (outcome.conformance?.findings.length ?? 0)} finding(s)`

const unfinished = (outcome: ReviewOutcome) => [
    ...(outcome.incompleteGroups.length === 0
        ? []
        : [
              `${outcome.incompleteGroups.length} of ${outcome.groups.length} group(s) not finished: ${outcome.incompleteGroups
                  .map((number) => {
                      const group = outcome.groups[number - 1]

                      return group === undefined ? `group ${number}` : groupName(group, number - 1)
                  })
                  .join(', ')}`,
          ]),
    ...(outcome.conformance?.status === 'incomplete' ? ['spec conformance not checked'] : []),
]

export const describeReview = (outcome: ReviewOutcome) => {
    const groups = `${outcome.groups.length} group(s)${outcome.effort === undefined ? '' : `, effort ${outcome.effort}`}`

    switch (outcome._tag) {
        case 'clean': {
            return `clean, ${groups}`
        }

        case 'findings': {
            return `${findingCount(outcome)}, ${groups}`
        }

        case 'incomplete': {
            return ['incomplete', findingCount(outcome), ...unfinished(outcome)].join(', ')
        }

        case 'quota': {
            return `quota, ${outcome.groups.filter((group) => group.done).length} of ${outcome.groups.length} group(s) done`
        }
    }
}

const filterSummaryLines = (outcome: ReviewOutcome): string[] =>
    outcome.dropped.length === 0 && outcome.rejectedDrops === 0
        ? []
        : [`filter dropped ${outcome.dropped.length} finding(s) and rejected ${outcome.rejectedDrops} drop proposal(s)`]

const droppedFindingLines = (dropped: readonly DroppedFinding[]): string[] =>
    dropped.flatMap((finding) => [
        `- dropped [${finding.severity} ${finding.category}] ${finding.path}:${lineRange(finding)}: ${finding.message}`,
        `  reason: ${finding.reason}`,
        `  evidence: ${finding.evidence.path}:${lineRange(finding.evidence)}`,
    ])

export const reviewOutputLines = (id: string, outcome: ReviewOutcome, protect: Protect = identity): string[] => [
    `review ${protect(id)}: ${describeReview(outcome)}`,
    ...reviewResultLines(outcome, protect).map((line) => labelLines(line, protect(id))),
    ...(outcome.unanchored === 0 ? [] : [`dropped ${outcome.unanchored} finding(s) not anchored to a changed line`]),
    ...(outcome.outOfScope === 0
        ? []
        : [`dropped ${outcome.outOfScope} style or documentation finding(s) that cite no review rule`]),
    ...((outcome.conformance?.unanchored ?? 0) === 0
        ? []
        : [`dropped ${outcome.conformance?.unanchored} conformance finding(s) whose code was not found`]),
    ...filterSummaryLines(outcome),
    ...aggregationLines(outcome),
    ...judgeLines(outcome, protect),
]

export const reviewExitCode = (outcome: ReviewOutcome) => {
    switch (outcome._tag) {
        case 'clean': {
            return 0
        }

        case 'quota': {
            return 3
        }

        case 'findings':

        case 'incomplete': {
            return 4
        }
    }
}

export const reviewOutcomeOf = (run: ReviewRun) => (run.status === 'running' ? 'in progress' : run.outcome._tag)

export const reviewStatusLines = (id: string, run: ReviewRun): string[] => {
    const { outcome } = run

    return [
        `run: ${id}`,
        'stage: review',
        `status: ${run.status}`,
        `base: ${outcome.base}`,
        `head: ${outcome.head}`,
        ...(outcome.effort === undefined ? [] : [`effort: ${outcome.effort}`]),
        `grouping: ${outcome.grouping}`,
        `outcome: ${run.status === 'running' ? 'in progress' : describeReview(outcome)}`,
        ...outcome.groups.map(
            (group, index) =>
                `${groupName(group, index)}: ${group.done ? 'done' : 'pending'}, ${group.rounds.length} round(s), files: ${group.files.join(', ')}${group.rules.length === 0 ? '' : `, rules: ${group.rules.join(', ')}`}`,
        ),
        ...(outcome.conformance === undefined ? [] : [`conformance: ${outcome.conformance.status}`]),
        ...(outcome.aggregation === undefined
            ? []
            : [
                  `aggregation: ${outcome.aggregation.status}${outcome.aggregation.reason === undefined ? '' : ` (${outcome.aggregation.reason})`}`,
              ]),
        ...reviewResultLines(outcome),
        ...filterSummaryLines(outcome),
        ...droppedFindingLines(outcome.dropped),
        ...judgeLines(outcome, identity),
        `history: git log ${runReferenceOf('review', id)}`,
    ]
}
