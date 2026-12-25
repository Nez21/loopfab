import { resolve } from 'node:path'

import type { ArchiveInput, ArchiveOutcome } from '@loopfab/archive'
import { StageFailure, issueDigest, isPathMatch } from '@loopfab/build'
import type { BuildOutcome, FixedDirectory } from '@loopfab/build'
import { RunState, Spec, reportSaved, withEventSource } from '@loopfab/contracts'
import type { WorkItem } from '@loopfab/contracts'
import type { ReviewOutcome } from '@loopfab/review'
import type { Sandbox } from '@loopfab/sandbox'
import type { ScriptInput, ScriptOutcome } from '@loopfab/script'
import type { SpecOutcome } from '@loopfab/spec'
import { makeOpenSpec } from '@loopfab/spec-egm-openspec'
import { makeGitRunState } from '@loopfab/state-gitref'
import { loadVerify, seriousCount } from '@loopfab/verify'
import type { AcceptanceItem, VerifyOutcome } from '@loopfab/verify'
import { Clock, Effect, Layer, Option, Result, Schema } from 'effect'

import { agentAccess, attemptInput } from './agent.ts'
import type { Ask } from './ask.ts'
import { commitMessage, dependencyChangesOf, loadConfig, workflowsOf } from './config.ts'
import { Refused, RunEnded, withRefusalWorkItem } from './errors.ts'
import { withFeedback } from './feedback.ts'
import { git } from './git.ts'
import { loadInstructions } from './instructions.ts'
import { reportQuestions, runStage } from './lifecycle.ts'
import { output } from './output.ts'
import {
    authorOf,
    checkHost,
    checkSandbox,
    checkSpecProject,
    checkSubmodules,
    cleanWorktree,
    readIssueFile,
    refuse,
    refuseExistingBranch,
    repositoryOf,
    resolveBase,
} from './preflight.ts'
import type { Prepared } from './preflight.ts'
import type { AgentRequest } from './request.ts'
import { reviewResultLines, selectionOf } from './review.ts'
import type { Review } from './review.ts'
import type { Build } from './run.ts'
import { buildSettings, reviewSettings, scriptSettings, specSettings, verifySettings } from './settings.ts'
import { loadSkills } from './skills.ts'
import type { SpecStation } from './spec.ts'
import { branchOf } from './stage.ts'
import { describeFailedCommand, describeOutcome, formatAnswers, planningLines, questionLines } from './summary.ts'
import { noteRun } from './telemetry.ts'
import { clarifyFeedback, verifyFeedback } from './verify.ts'
import type { Verify } from './verify.ts'
import { DEFAULT_MAX_STEPS, DONE, STOP, isGate, isScript, isTool, kindOf, routeOf } from './workflow.ts'
import type { ScriptStep, StageStep, Workflow, WorkflowStep } from './workflow.ts'

export const WORKFLOW_NAMESPACE = 'workflow'
const RECORD_FILE = 'workflow.json'
const FEEDBACK_TAIL_BYTES = 8 * 1024
const ARCHIVE_TIMEOUT_MS = 300_000

export interface WorkflowRequest extends AgentRequest {
    readonly json?: boolean
    readonly workflow: string
    readonly check: {
        readonly command: Option.Option<string>
        readonly timeoutSeconds: Option.Option<number>
    }
    readonly acceptance: Option.Option<string>
    readonly answers: Option.Option<string>
}

export type Archive = (input: ArchiveInput) => Effect.Effect<ArchiveOutcome, StageFailure, Sandbox | Spec>

export type Script = (input: ScriptInput) => Effect.Effect<ScriptOutcome, StageFailure, Sandbox>

export interface WorkflowStations {
    readonly build: Build
    readonly spec: SpecStation
    readonly archive: Archive
    readonly script: Script
    readonly review: Review
    readonly verify: Verify
}

const StepRecord = Schema.Struct({
    step: Schema.String,
    stage: Schema.Literals(['spec', 'build', 'review', 'verify', 'approval', 'archive', 'script']),
    namespace: Schema.optionalKey(Schema.String),
    outcome: Schema.optionalKey(Schema.String),
    branch: Schema.optionalKey(Schema.String),
    commit: Schema.optionalKey(Schema.String),
    dependencies: Schema.optionalKey(Schema.Array(Schema.String)),
    matching: Schema.optionalKey(Schema.Array(Schema.String)),
    failing: Schema.optionalKey(Schema.Int),
    exitCode: Schema.optionalKey(Schema.Int),
    disputes: Schema.optionalKey(Schema.String),
})

const WorkflowEnd = Schema.Literals(['done', 'stop', 'budget-exhausted', 'stalled'])

const WorkflowRecord = Schema.Struct({
    version: Schema.Literal(1),
    workflow: Schema.String,
    base: Schema.String,
    issue: Schema.String,
    steps: Schema.Array(StepRecord),
    feedback: Schema.optionalKey(Schema.String),
    end: Schema.optionalKey(WorkflowEnd),
})

export type WorkflowRecord = typeof WorkflowRecord.Type
export type StepRecord = typeof StepRecord.Type
export type WorkflowEnd = typeof WorkflowEnd.Type

interface Decision {
    readonly _tag: 'approved' | 'rejected'
    readonly branch: string
    readonly commit: string
}

export type StepRun =
    | { readonly step: string; readonly stage: 'build'; readonly outcome: BuildOutcome }
    | { readonly step: string; readonly stage: 'spec'; readonly outcome: SpecOutcome }
    | { readonly step: string; readonly stage: 'approval'; readonly outcome: Decision }
    | { readonly step: string; readonly stage: 'archive'; readonly outcome: ArchiveOutcome }
    | { readonly step: string; readonly stage: 'review'; readonly outcome: ReviewOutcome }
    | { readonly step: string; readonly stage: 'script'; readonly outcome: ScriptOutcome }
    | {
          readonly step: string
          readonly stage: 'verify'
          readonly outcome: VerifyOutcome
          readonly plan: readonly AcceptanceItem[]
      }

export type WorkflowResult =
    | {
          readonly _tag: 'ended'
          readonly end: WorkflowEnd
          readonly last: Option.Option<StepRun>
          readonly note?: string
      }
    | { readonly _tag: 'paused'; readonly last: StepRun }
    | { readonly _tag: 'awaiting-approval'; readonly step: string; readonly branch: string; readonly commit: string }
    | { readonly _tag: 'failed'; readonly step: string; readonly failure: StageFailure }

const stateFailure = (operation: string) => (error: { readonly _tag: string; readonly detail?: string | undefined }) =>
    new StageFailure({
        phase: 'state',
        operation,
        ...(error._tag === 'run-conflict' && { detail: 'the workflow record changed during the run' }),
        ...(error.detail !== undefined && { detail: error.detail }),
    })

class WorkflowSaveFailure extends Schema.TaggedError<WorkflowSaveFailure>()('WorkflowSaveFailure', {
    workItem: Schema.String,
    failure: StageFailure,
}) {}

const decodeRecord = Schema.decodeUnknownEffect(Schema.fromJsonString(WorkflowRecord), { onExcessProperty: 'error' })

export const loadWorkflowRun = Effect.fnUntraced(function* (id: string) {
    const state = yield* RunState
    const stored = yield* state.load(id)

    if (Option.isNone(stored)) {
        return Option.none()
    }

    const file = stored.value.files.get(RECORD_FILE)
    const record = yield* decodeRecord(file === undefined ? '' : new TextDecoder().decode(file)).pipe(
        Effect.mapError(
            () => new StageFailure({ phase: 'state', operation: 'read-workflow', detail: `run ${id} is unreadable` }),
        ),
    )

    return Option.some({ record, status: stored.value.status, revision: stored.value.revision })
})

const latestSpecCommit = (steps: readonly StepRecord[]) =>
    Option.fromNullishOr(steps.findLast((step) => step.stage === 'spec' && step.commit !== undefined)?.commit)

const latestBuildCommit = (steps: readonly StepRecord[]) =>
    Option.fromNullishOr(
        steps.findLast((step) => (step.stage === 'build' || step.stage === 'archive') && step.commit !== undefined)
            ?.commit,
    )

// A review fix can sit between the disputing build and verify, so look back to the previous verify, which already ruled on anything older.
const latestDisputes = (steps: readonly StepRecord[]) => {
    const since = steps.slice(steps.findLastIndex((step) => step.stage === 'verify' && step.outcome !== undefined) + 1)
    const disputes = since.findLast((step) => step.stage === 'build' && step.disputes !== undefined)?.disputes

    return disputes === undefined ? {} : { disputes }
}

const latestPublished = (id: string, steps: readonly StepRecord[]) =>
    Option.fromNullishOr(steps.findLast((step) => step.stage !== 'approval' && step.commit !== undefined)).pipe(
        Option.map((step) => ({
            branch: branchOf(step.stage === 'spec' ? 'spec' : 'build', id),
            commit: step.commit!,
        })),
    )

const tail = (text: string) => {
    const bytes = Buffer.from(text, 'utf8')

    return bytes.length <= FEEDBACK_TAIL_BYTES ? text : bytes.subarray(-FEEDBACK_TAIL_BYTES).toString('utf8')
}

const outputTails = (check: { readonly stdout: string; readonly stderr: string }) => [
    'stdout (tail):',
    tail(check.stdout),
    '',
    'stderr (tail):',
    tail(check.stderr),
]

const scriptFeedback = (step: string, outcome: Extract<ScriptOutcome, { readonly _tag: 'failed' }>) =>
    [
        `The script step ${step} failed on this build: ${describeFailedCommand(outcome.check)}. Command:`,
        '',
        outcome.command,
        '',
        ...outputTails(outcome.check),
    ].join('\n')

const buildFeedback = (outcome: BuildOutcome): string => {
    const check = 'check' in outcome ? outcome.check : outcome.checks.at(-1)
    const lines = [`The build of this change ended ${describeOutcome(outcome)}.`]

    if (check !== undefined) {
        lines.push('', 'Check stdout (tail):', tail(check.stdout), '', 'Check stderr (tail):', tail(check.stderr))
    }

    return lines.join('\n')
}

type BuildSettings = Effect.Success<ReturnType<typeof buildSettings>>
type SpecSettings = Effect.Success<ReturnType<typeof specSettings>>
type ReviewSettings = Effect.Success<ReturnType<typeof reviewSettings>>
type VerifySettings = Effect.Success<ReturnType<typeof verifySettings>>

const reviewFeedback = (outcome: ReviewOutcome) =>
    [`The code review of the build at ${outcome.head} found these problems:`, '', ...reviewResultLines(outcome)].join(
        '\n',
    )

interface WorkflowContext {
    readonly request: WorkflowRequest
    readonly prepared: Prepared
    readonly workflow: Workflow
    readonly name: string
    readonly build: Option.Option<BuildSettings>
    readonly spec: Option.Option<SpecSettings>
    readonly review: Option.Option<ReviewSettings>
    readonly verify: Option.Option<VerifySettings>
}

const prepareWorkflow = Effect.fn('cli.workflow.preflight')(function* (request: WorkflowRequest) {
    const { endpoint, key } = yield* checkHost(request)
    const issuePath = resolve(request.cwd, request.issue)
    const workItem: WorkItem = yield* readIssueFile(issuePath)
    const { id } = workItem

    return yield* Effect.gen(function* () {
        const repository = yield* repositoryOf(request.cwd)
        const recorded = yield* loadWorkflowRun(id).pipe(
            Effect.provide(makeGitRunState(repository, WORKFLOW_NAMESPACE)),
            Effect.mapError(
                (failure) => new Refused({ reason: `cannot read run ${id}: ${failure.detail ?? failure.operation}` }),
            ),
        )

        if (Option.isSome(recorded)) {
            const { record, status } = recorded.value

            if (status === 'finished') {
                return yield* refuse(
                    `workflow run ${id} already finished (${record.end ?? 'no outcome'}); delete it with \`git update-ref -d refs/loopfab/runs/${WORKFLOW_NAMESPACE}/${id}\` to start over`,
                )
            }

            if (record.workflow !== request.workflow) {
                return yield* refuse(`run ${id} was started with workflow ${record.workflow}`)
            }

            if (record.issue !== issueDigest(workItem.body)) {
                return yield* refuse(`the issue changed since run ${id} started`)
            }
        }

        const base = yield* resolveBase(
            repository,
            Option.map(recorded, (run) => run.record.base),
            id,
        )
        yield* checkSubmodules(repository, base)
        const config = yield* loadConfig(repository, base)
        const instructions = yield* loadInstructions(repository, base)
        const skills = yield* loadSkills(repository, base)
        const workflows = workflowsOf(config)
        const workflow = workflows[request.workflow]

        if (workflow === undefined) {
            return yield* refuse(
                `unknown workflow ${request.workflow}; known: ${Object.keys(workflows)
                    .toSorted((left, right) => left.localeCompare(right))
                    .join(', ')}`,
            )
        }

        yield* noteRun({ workflow: request.workflow })

        if (Option.isNone(recorded)) {
            if (Object.values(workflow.steps).some((step) => kindOf(step) === 'spec')) {
                yield* checkSpecProject(repository, base)
            }

            yield* cleanWorktree(repository, issuePath)
            yield* refuseExistingBranch(repository, branchOf('spec', id))
            yield* refuseExistingBranch(repository, branchOf('build', id))

            if (Object.values(workflow.steps).some((step) => kindOf(step) === 'verify')) {
                yield* refuseExistingBranch(repository, `loopfab/verify/${id}`)
            }
        }

        const author = yield* authorOf(repository)
        yield* checkSandbox

        const prepared: Prepared = {
            repository,
            base,
            recorded: Option.none(),
            workItem,
            fixed: Option.none(),
            author,
            key,
            endpoint,
            config,
            instructions,
            skills,
        }

        return { prepared, workflow, recorded }
    }).pipe(withRefusalWorkItem(id))
})

const runBuildStep = Effect.fnUntraced(function* (
    context: WorkflowContext,
    stations: WorkflowStations,
    record: WorkflowRecord,
    step: StageStep,
    namespace: string,
) {
    const { request, prepared } = context
    const { steps } = record
    const settings = Option.getOrThrow(context.build)
    const isRevision = step.feedback === true || isDependencyWait(steps.at(-2))
    const spec = latestSpecCommit(steps)
    const implementation = Option.isSome(spec)
        ? Option.some((yield* Spec).implementation(prepared.workItem.id))
        : Option.none()
    const planned = Option.match(implementation, {
        onNone: () => prepared.workItem,
        onSome: (found) => ({ id: prepared.workItem.id, body: found.prompt }),
    })
    const workItem = isRevision ? { ...planned, body: withFeedback(planned.body, record.feedback ?? '') } : planned
    const base = isRevision ? latestBuildCommit(steps) : spec
    const fixed: Option.Option<FixedDirectory> = Option.map(implementation, (found) => ({
        directory: found.directory,
        editable: found.editable,
    }))
    const attempt = yield* attemptInput(
        request,
        settings.agent,
        { ...prepared, base: Option.getOrElse(base, () => prepared.base), workItem },
        commitMessage(prepared.config, 'build', workItem.id),
    )

    return yield* stations
        .build({
            ...attempt,
            check: settings.check,
            maxRepairs: settings.maxRepairs,
            paths: settings.paths,
            dependencies: settings.dependencies,
            fixed,
            revision: isRevision,
        })
        .pipe(Effect.provide(makeGitRunState(prepared.repository, namespace)))
}, Effect.scoped)

const runReviewStep = Effect.fnUntraced(function* (
    context: WorkflowContext,
    stations: WorkflowStations,
    steps: readonly StepRecord[],
    namespace: string,
) {
    const { request, prepared } = context
    const settings = Option.getOrThrow(context.review)
    const spec = yield* Spec

    return yield* stations
        .review({
            repository: prepared.repository,
            id: prepared.workItem.id,
            base: Option.getOrElse(latestSpecCommit(steps), () => prepared.base),
            head: Option.getOrThrow(latestBuildCommit(steps)),
            selection: selectionOf(prepared.config),
            rounds: settings.rounds,
            fixSeverity: settings.fixSeverity,
            effort: settings.effort,
            specDirectory: spec.conformance(prepared.workItem.id).directory,
            ...(yield* agentAccess(request, settings.agent, prepared)),
        })
        .pipe(
            Effect.catchTag('ReviewRefused', (refused) =>
                Effect.fail(new StageFailure({ phase: 'input', operation: 'plan-review', detail: refused.reason })),
            ),
            Effect.provide(makeGitRunState(prepared.repository, namespace)),
        )
}, Effect.scoped)

const runVerifyStep = Effect.fnUntraced(function* (
    context: WorkflowContext,
    stations: WorkflowStations,
    steps: readonly StepRecord[],
    namespace: string,
) {
    const { request, prepared } = context
    const settings = Option.getOrThrow(context.verify)
    const { id } = prepared.workItem
    const seconds = Math.floor((yield* Clock.currentTimeMillis) / 1000)
    const state = makeGitRunState(prepared.repository, namespace)
    const spec = yield* Spec
    const outcome = yield* stations
        .verify({
            repository: prepared.repository,
            id,
            base: prepared.base,
            head: Option.getOrThrow(latestBuildCommit(steps)),
            identity: { ...prepared.author, timestamp: seconds },
            message: commitMessage(prepared.config, 'tests', id),
            checkImage: settings.agent.checkImage,
            acceptance: settings.acceptance,
            maxRepairs: settings.maxRepairs,
            dependencies: settings.dependencies,
            conformance: Option.some(spec.conformance(id)),
            ...latestDisputes(steps),
            ...(yield* agentAccess(request, settings.agent, prepared)),
        })
        .pipe(Effect.provide(state))
    const recorded = yield* loadVerify(id).pipe(Effect.mapError(stateFailure('load-verify')), Effect.provide(state))

    return { outcome, plan: Option.match(recorded, { onNone: () => [], onSome: (run) => run.progress.plan }) }
}, Effect.scoped)

const verifiedTests = Effect.fnUntraced(function* (context: WorkflowContext, steps: readonly StepRecord[]) {
    const { prepared } = context
    const verify = steps.findLast((step) => step.stage === 'verify')

    if (verify?.outcome !== 'passed' || verify.namespace === undefined) {
        return Option.none()
    }

    const recorded = yield* loadVerify(prepared.workItem.id).pipe(
        Effect.mapError(stateFailure('load-verify')),
        Effect.provide(makeGitRunState(prepared.repository, verify.namespace)),
    )

    return Option.flatMap(recorded, ({ progress }) =>
        progress.published === undefined || progress.tests === undefined
            ? Option.none()
            : Option.some({
                  commit: progress.published,
                  files: progress.tests.files,
                  retired: progress.retired ?? [],
                  message: commitMessage(prepared.config, 'tests', prepared.workItem.id),
              }),
    )
})

const runArchiveStep = Effect.fnUntraced(function* (
    context: WorkflowContext,
    stations: WorkflowStations,
    steps: readonly StepRecord[],
) {
    const { prepared } = context
    const settings = Option.getOrThrow(context.build)
    const seconds = Math.floor((yield* Clock.currentTimeMillis) / 1000)

    return yield* stations.archive({
        repository: prepared.repository,
        id: prepared.workItem.id,
        tests: yield* verifiedTests(context, steps),
        base: Option.getOrThrow(latestBuildCommit(steps)),
        branch: branchOf('build', prepared.workItem.id),
        image: settings.agent.agentImage,
        timeoutMs: ARCHIVE_TIMEOUT_MS,
        message: commitMessage(prepared.config, 'archive', prepared.workItem.id),
        identity: { ...prepared.author, timestamp: seconds },
    })
})

const runSpecStep = Effect.fnUntraced(function* (
    context: WorkflowContext,
    stations: WorkflowStations,
    record: WorkflowRecord,
    step: StageStep,
    namespace: string,
    answers: Option.Option<string>,
) {
    const { request, prepared } = context
    const settings = Option.getOrThrow(context.spec)
    const isRevision = step.feedback === true
    const base = isRevision ? Option.getOrThrow(latestSpecCommit(record.steps)) : prepared.base
    const attempt = yield* attemptInput(
        request,
        settings.agent,
        { ...prepared, base },
        commitMessage(prepared.config, 'spec', prepared.workItem.id),
    )

    return yield* stations
        .spec({
            ...attempt,
            checkTimeoutMs: settings.checkTimeoutMs,
            maxRepairs: settings.maxRepairs,
            maxQuestionRounds: settings.maxQuestionRounds,
            answers,
            feedback: isRevision ? Option.fromNullishOr(record.feedback) : Option.none(),
        })
        .pipe(Effect.provide(Layer.merge(makeGitRunState(prepared.repository, namespace), makeOpenSpec())))
}, Effect.scoped)

const runScriptStep = Effect.fnUntraced(function* (
    context: WorkflowContext,
    stations: WorkflowStations,
    steps: readonly StepRecord[],
    step: ScriptStep,
) {
    return yield* stations.script({
        repository: context.prepared.repository,
        commit: Option.getOrThrow(latestBuildCommit(steps)),
        ...scriptSettings(step, Option.getOrThrow(context.build)),
    })
})

const isDependencyWait = (step: StepRecord | undefined) => step?.stage === 'approval' && step.dependencies !== undefined

const runsOf = (steps: readonly StepRecord[], step: string) =>
    steps.filter((recorded) => recorded.step === step && !isDependencyWait(recorded)).length

const SKIPPED = 'skipped'

const targetAfter = (workflow: Workflow, last: StepRecord) => {
    if (last.stage === 'approval' && last.outcome === SKIPPED) {
        return routeOf(workflow, last.step, 'approved')
    }

    if (!isDependencyWait(last)) {
        return routeOf(workflow, last.step, last.outcome ?? '')
    }

    return last.outcome === 'approved' ? routeOf(workflow, last.step, 'published') : last.step
}

const namespaceOf = (name: string, steps: readonly StepRecord[], step: string, stage: string) =>
    stage === 'verify' ? `${name}-${step}` : `${name}-${step}-${runsOf(steps, step) + 1}`

type Next =
    | { readonly _tag: 'end'; readonly end: WorkflowEnd; readonly note?: string }
    | { readonly _tag: 'step'; readonly step: StepRecord }

const ending = (end: WorkflowEnd, note?: string): Next => ({ _tag: 'end', end, ...(note !== undefined && { note }) })

const COUNTED_STAGES: ReadonlySet<string> = new Set(['spec', 'build', 'review', 'verify', 'script'])

const stageRuns = (steps: readonly StepRecord[]) => steps.filter((step) => COUNTED_STAGES.has(step.stage)).length

const nextStep = (name: string, id: string, workflow: Workflow, record: WorkflowRecord): Next => {
    const last = record.steps.at(-1)
    const target = last === undefined ? workflow.start : targetAfter(workflow, last)

    if (target === DONE || target === STOP) {
        return ending(target === DONE ? 'done' : 'stop')
    }

    const definition = workflow.steps[target]

    if (definition === undefined) {
        return ending('stop', `no step named ${target}`)
    }

    if (isGate(definition)) {
        return Option.match(latestPublished(id, record.steps), {
            onNone: () => ending('stop', `step ${target} has nothing to approve`),
            onSome: (subject) => ({ _tag: 'step', step: { step: target, stage: 'approval', ...subject } }),
        })
    }

    if (isTool(definition)) {
        return Option.isNone(latestBuildCommit(record.steps))
            ? ending('stop', `step ${target} has no published build to archive`)
            : { _tag: 'step', step: { step: target, stage: 'archive' } }
    }

    if (definition.maxRuns !== undefined && runsOf(record.steps, target) >= definition.maxRuns) {
        return ending('budget-exhausted', `step ${target} already ran ${definition.maxRuns} time(s)`)
    }

    if (stageRuns(record.steps) >= (workflow.maxSteps ?? DEFAULT_MAX_STEPS)) {
        return ending('budget-exhausted', `next step: ${target}`)
    }

    if (isScript(definition)) {
        return Option.isNone(latestBuildCommit(record.steps))
            ? ending('stop', `step ${target} has no published build to run on`)
            : { _tag: 'step', step: { step: target, stage: 'script' } }
    }

    if (
        (definition.stage === 'review' || definition.stage === 'verify') &&
        Option.isNone(latestBuildCommit(record.steps))
    ) {
        return ending('stop', `step ${target} has no published build to ${definition.stage}`)
    }

    if (definition.feedback === true) {
        const isBuild = definition.stage === 'build'
        const subject = isBuild ? latestBuildCommit(record.steps) : latestSpecCommit(record.steps)

        if (record.feedback === undefined || Option.isNone(subject)) {
            return ending('stop', `step ${target} has no published ${isBuild ? 'build' : 'spec'} and feedback`)
        }
    }

    return {
        _tag: 'step',
        step: {
            step: target,
            stage: definition.stage,
            namespace: namespaceOf(name, record.steps, target, definition.stage),
        },
    }
}

const feedbackOf = (run: StepRun, reply: string): Option.Option<string> => {
    if (run.stage === 'approval') {
        return run.outcome._tag === 'rejected'
            ? Option.some(`The reviewer rejected ${run.outcome.branch} at ${run.outcome.commit}:\n\n${reply}`)
            : Option.none()
    }

    if (run.stage === 'review') {
        return run.outcome._tag === 'findings' ? Option.some(reviewFeedback(run.outcome)) : Option.none()
    }

    if (run.stage === 'script') {
        return run.outcome._tag === 'failed' ? Option.some(scriptFeedback(run.step, run.outcome)) : Option.none()
    }

    if (run.stage === 'verify') {
        if (run.outcome._tag === 'plan-disputed') {
            return Option.some(clarifyFeedback(run.outcome.disputes, run.plan))
        }

        return run.outcome._tag === 'failed' ? Option.some(verifyFeedback(run.outcome, run.plan)) : Option.none()
    }

    return run.stage === 'build' && run.outcome._tag !== 'published'
        ? Option.some(buildFeedback(run.outcome))
        : Option.none()
}

const completeStep = (record: WorkflowRecord, run: StepRun, reply = ''): WorkflowRecord => {
    const current = record.steps.at(-1)!
    const finished: StepRecord = {
        ...current,
        outcome: run.outcome._tag,
        ...((run.outcome._tag === 'published' || run.outcome._tag === 'archived') &&
            run.stage !== 'approval' && { commit: run.outcome.commit }),
        ...(run.stage === 'verify' && { failing: failingOf(run.outcome) }),
        ...(run.stage === 'script' &&
            run.outcome._tag === 'failed' &&
            run.outcome.check._tag === 'exited' && { exitCode: run.outcome.check.exitCode }),
        ...(run.stage === 'build' &&
            run.outcome._tag === 'published' &&
            run.outcome.disputes !== undefined && { disputes: run.outcome.disputes }),
    }
    const feedback = feedbackOf(run, reply)

    return {
        ...record,
        ...(Option.isSome(feedback) && { feedback: feedback.value }),
        steps: [...record.steps.slice(0, -1), finished],
    }
}

const failingOf = (outcome: VerifyOutcome) =>
    outcome._tag === 'failed'
        ? outcome.items.filter((item) => item.verdict === 'fail').length +
          (outcome.regressions?.length ?? 0) +
          seriousCount(outcome.conformance)
        : 0

const stalledNote = (steps: readonly StepRecord[]): string | undefined => {
    const latest = steps.at(-1)

    if (latest?.stage !== 'verify' || latest.outcome !== 'failed' || latest.failing === undefined) {
        return undefined
    }

    const previous = steps.slice(0, -1).findLast((step) => step.stage === 'verify')

    if (previous?.outcome !== 'failed' || previous.failing === undefined || latest.failing < previous.failing) {
        return undefined
    }

    return `verify step ${latest.step} still fails ${latest.failing} scenario(s) after ${previous.failing} before the repair`
}

const APPROVE = 'yes'

const decide = (reply: string): Option.Option<'approved' | 'rejected'> => {
    const trimmed = reply.trim()

    if (trimmed === '') {
        return Option.none()
    }

    return Option.some(trimmed.toLowerCase() === APPROVE ? 'approved' : 'rejected')
}

const approvalQuestion = (branch: string, commit: string, matching: readonly string[] = []) => ({
    question: `Approve ${branch} at ${commit}?`,
    context: `${matching.length === 0 ? '' : `Matching files: ${matching.join(', ')}. `}Reply ${APPROVE} to approve, or give the reasons to reject.`,
})

const dependencyQuestion = (branch: string, commit: string, files: readonly string[]) => ({
    question: `Approve the dependency changes in ${branch} at ${commit}?`,
    context: `Changed dependency files: ${files.join(', ')}. Reply ${APPROVE} to approve, or give the reasons to reject; a rejection revises the build.`,
})

// Renames are off so that a file moved out of a guarded folder still shows its old path.
const changedFiles = Effect.fnUntraced(function* (repository: string, base: string, commit: string) {
    const listed = yield* git(repository, [
        'diff-tree',
        '-r',
        '-z',
        '--name-only',
        '--no-renames',
        '--ignore-submodules=none',
        base,
        commit,
    ])

    return listed.code === 0
        ? listed.stdout.split('\0').filter((path) => path !== '')
        : yield* new StageFailure({ phase: 'input', operation: 'list-changed-files' })
})

const decideGate = Effect.fnUntraced(function* (context: WorkflowContext, record: WorkflowRecord, step: StepRecord) {
    const definition = context.workflow.steps[step.step]

    if (definition === undefined || !isGate(definition) || definition.when === undefined) {
        return step
    }

    const { paths } = definition.when
    const changed = yield* changedFiles(context.prepared.repository, record.base, step.commit!)
    const matching = changed.filter((path) => paths.some((glob) => isPathMatch(path, glob)))

    return matching.length === 0 ? { ...step, outcome: SKIPPED } : { ...step, matching }
})

const dependencyWait = (context: WorkflowContext, run: StepRun): Option.Option<StepRecord> =>
    run.stage === 'build' &&
    run.outcome._tag === 'published' &&
    run.outcome.dependencyFiles.length > 0 &&
    dependencyChangesOf(context.prepared.config) === 'approve'
        ? Option.some({
              step: run.step,
              stage: 'approval',
              branch: branchOf('build', context.prepared.workItem.id),
              commit: run.outcome.commit,
              dependencies: run.outcome.dependencyFiles,
          })
        : Option.none()

const runStep = (
    context: WorkflowContext,
    stations: WorkflowStations,
    record: WorkflowRecord,
    current: StepRecord,
    definition: Exclude<WorkflowStep, { readonly gate: unknown }>,
    answers: Option.Option<string>,
) => {
    if (isTool(definition)) {
        return runArchiveStep(context, stations, record.steps).pipe(
            Effect.map((outcome): StepRun => ({ step: current.step, stage: 'archive', outcome })),
        )
    }

    if (isScript(definition)) {
        return runScriptStep(context, stations, record.steps, definition).pipe(
            Effect.map((outcome): StepRun => ({ step: current.step, stage: 'script', outcome })),
        )
    }

    if (current.stage === 'build') {
        return runBuildStep(context, stations, record, definition, current.namespace!).pipe(
            Effect.map((outcome): StepRun => ({ step: current.step, stage: 'build', outcome })),
        )
    }

    if (current.stage === 'review') {
        return runReviewStep(context, stations, record.steps, current.namespace!).pipe(
            Effect.map((outcome): StepRun => ({ step: current.step, stage: 'review', outcome })),
        )
    }

    if (current.stage === 'verify') {
        return runVerifyStep(context, stations, record.steps, current.namespace!).pipe(
            Effect.map((result): StepRun => ({ step: current.step, stage: 'verify', ...result })),
        )
    }

    return runSpecStep(context, stations, record, definition, current.namespace!, answers).pipe(
        Effect.map((outcome): StepRun => ({ step: current.step, stage: 'spec', outcome })),
    )
}

export const runWorkflow = Effect.fn('cli.workflow')(function* <R>(
    request: WorkflowRequest,
    stations: WorkflowStations,
    ask: Option.Option<Ask<R>>,
    rerunArgs?: readonly string[],
) {
    const { prepared, workflow, recorded } = yield* prepareWorkflow(request)
    const stages = new Set(Object.values(workflow.steps).map((step) => kindOf(step)))
    const { id } = prepared.workItem
    const context = yield* Effect.gen(function* (): Effect.fn.Return<WorkflowContext, Refused> {
        return {
            request,
            prepared,
            workflow,
            name: request.workflow,
            build:
                stages.has('build') || stages.has('archive') || stages.has('script')
                    ? Option.some(
                          yield* buildSettings(
                              { ...request, maxRepairs: Option.none(), feedback: Option.none() },
                              prepared,
                          ),
                      )
                    : Option.none(),
            spec: stages.has('spec')
                ? Option.some(
                      yield* specSettings(
                          {
                              ...request,
                              checkTimeoutSeconds: Option.none(),
                              maxRepairs: Option.none(),
                              maxQuestionRounds: Option.none(),
                          },
                          prepared,
                      ),
                  )
                : Option.none(),
            review: stages.has('review')
                ? Option.some(
                      yield* reviewSettings(
                          { ...request, id: prepared.workItem.id, rounds: Option.none(), effort: Option.none() },
                          prepared,
                      ),
                  )
                : Option.none(),
            verify: stages.has('verify')
                ? Option.some(
                      yield* verifySettings(
                          {
                              ...request,
                              id,
                              acceptance: { command: request.acceptance, timeoutSeconds: Option.none() },
                              maxRepairs: Option.none(),
                          },
                          prepared,
                      ),
                  )
                : Option.none(),
        }
    }).pipe(withRefusalWorkItem(id))
    const state = makeGitRunState(prepared.repository, WORKFLOW_NAMESPACE)

    let record: WorkflowRecord = Option.match(recorded, {
        onNone: () => ({
            version: 1,
            workflow: request.workflow,
            base: prepared.base,
            issue: issueDigest(prepared.workItem.body),
            steps: [],
        }),
        onSome: (run) => run.record,
    })
    let revision = Option.map(recorded, (run) => run.revision)
    let answers = request.answers
    const askQuestions = (asking: Ask<R>, questions: Parameters<Ask<R>>[0]) =>
        asking(questions).pipe(Effect.mapError(() => new RunEnded({ code: 130, workItem: id })))

    const save = (status: 'running' | 'paused' | 'finished', next: WorkflowRecord) =>
        Effect.gen(function* () {
            const runs = yield* RunState
            const saved = yield* runs.save(
                id,
                {
                    status,
                    checkpoint: Option.none(),
                    files: new Map([[RECORD_FILE, new TextEncoder().encode(JSON.stringify(next, undefined, 2))]]),
                },
                revision,
            )
            revision = Option.some(saved)
            record = next
            const step = next.steps.at(-1)?.step
            yield* withEventSource(
                reportSaved(runs.namespace ?? WORKFLOW_NAMESPACE, id, saved, status, Option.none()),
                {
                    workItem: id,
                    stage: WORKFLOW_NAMESPACE,
                    ...(step !== undefined && { step }),
                },
            )
        }).pipe(
            Effect.mapError(
                (error) => new WorkflowSaveFailure({ workItem: id, failure: stateFailure('save-workflow')(error) }),
            ),
            Effect.provide(state),
        )

    const end = (value: WorkflowEnd, last: Option.Option<StepRun>, note?: string) =>
        save('finished', { ...record, end: value }).pipe(
            Effect.as(ended({ _tag: 'ended', end: value, last, ...(note !== undefined && { note }) })),
        )
    const ended = (result: WorkflowResult) => ({ id, workflow: request.workflow, result })

    const awaitApproval = (current: StepRecord, stageAnswers: Option.Option<string>) =>
        Effect.gen(function* () {
            const source = { workItem: id, stage: current.stage, step: current.step }
            const branch = current.branch!
            const commit = current.commit!
            const questions = [
                current.dependencies === undefined
                    ? approvalQuestion(branch, commit, current.matching)
                    : dependencyQuestion(branch, commit, current.dependencies),
            ]
            const isAsked = Option.isNone(stageAnswers) && Option.isSome(ask)
            const reply = yield* Option.match(isAsked ? ask : Option.none(), {
                onNone: () => Effect.succeed(Option.getOrElse(stageAnswers, () => '')),
                onSome: (asking) =>
                    reportQuestions(source, questions, rerunArgs).pipe(
                        Effect.andThen(
                            Effect.forEach(questionLines(questions, current.step), output.log, { discard: true }),
                        ),
                        Effect.andThen(askQuestions(asking, questions)),
                        Effect.map((replies) => replies[0] ?? ''),
                    ),
            })
            const decision = decide(reply)

            if (Option.isNone(decision)) {
                yield* save('paused', record)

                if (!isAsked) {
                    yield* reportQuestions(source, questions, rerunArgs)
                }

                return Option.some(ended({ _tag: 'awaiting-approval', step: current.step, branch, commit }))
            }

            const run: StepRun = {
                step: current.step,
                stage: 'approval',
                outcome: { _tag: decision.value, branch, commit },
            }
            yield* save('running', completeStep(record, run, reply.trim()))
            const target = targetAfter(workflow, record.steps.at(-1)!)

            if (target === DONE || target === STOP) {
                return Option.some(yield* end(target === DONE ? 'done' : 'stop', Option.some(run)))
            }

            return Option.none<ReturnType<typeof ended>>()
        })

    if (Option.isNone(revision)) {
        yield* save('running', record)
    }

    for (;;) {
        const pending = record.steps.at(-1)
        const isResumed = pending !== undefined && pending.outcome === undefined

        if (!isResumed) {
            const next = nextStep(context.name, id, workflow, record)

            if (next._tag === 'end') {
                return yield* end(next.end, Option.none(), next.note)
            }

            const reached = yield* decideGate(context, record, next.step).pipe(Effect.result)

            if (Result.isFailure(reached)) {
                return ended({ _tag: 'failed', step: next.step.step, failure: reached.failure })
            }

            yield* save('running', { ...record, steps: [...record.steps, reached.success] })

            if (reached.success.outcome !== undefined) {
                continue
            }
        }

        const current = record.steps.at(-1)!
        const definition = workflow.steps[current.step]!
        const source = { workItem: id, stage: current.stage, step: current.step }
        const stageAnswers = isResumed ? answers : Option.none<string>()
        answers = Option.none()

        if (isGate(definition) || isDependencyWait(current)) {
            const result = yield* awaitApproval(current, stageAnswers)

            if (Option.isSome(result)) {
                return result.value
            }

            continue
        }

        const step = runStep(context, stations, record, current, definition, stageAnswers)
        const ran = yield* runStage(step, source, ({ outcome }) => outcome._tag).pipe(
            Effect.provide(makeOpenSpec()),
            Effect.map((success) => ({ _tag: 'ran', run: success }) as const),
            Effect.catchTag('StageFailure', (failure) => Effect.succeed({ _tag: 'failed', failure } as const)),
        )

        if (ran._tag === 'failed') {
            return ended({ _tag: 'failed', step: current.step, failure: ran.failure })
        }

        const { run } = ran
        const tag = run.outcome._tag

        if (tag === 'quota') {
            yield* save('paused', record)

            return ended({ _tag: 'paused', last: run })
        }

        if (run.stage === 'spec' && run.outcome._tag === 'questions') {
            const { questions } = run.outcome
            const brief = run.outcome.planning?.phase === 'alignment' ? run.outcome.planning.brief : undefined

            if (Option.isSome(ask)) {
                yield* reportQuestions(source, questions, rerunArgs, brief)
                yield* Effect.forEach(
                    [
                        `questions from step ${current.step} of run ${id}:`,
                        ...planningLines(run.outcome.planning, current.step),
                        ...questionLines(questions, current.step),
                    ],
                    (line) => output.log(line),
                    { discard: true },
                )
                answers = Option.some(formatAnswers(questions, yield* askQuestions(ask.value, questions)))
                continue
            }

            yield* save('paused', record)
            yield* reportQuestions(source, questions, rerunArgs, brief)

            return ended({ _tag: 'paused', last: run })
        }

        const completed = completeStep(record, run)
        const wait = dependencyWait(context, run)

        if (Option.isSome(wait)) {
            yield* save('running', { ...completed, steps: [...completed.steps, wait.value] })
            continue
        }

        yield* save('running', completed)

        const stall = stalledNote(completed.steps)

        if (stall !== undefined) {
            return yield* end('stalled', Option.some(run), stall)
        }

        const target = routeOf(workflow, current.step, tag)

        if (target === DONE || target === STOP) {
            return yield* end(target === DONE ? 'done' : 'stop', Option.some(run))
        }
    }
})

export const describeStepRecord = (step: StepRecord) => {
    if (step.stage === 'approval') {
        const files = step.dependencies === undefined ? '' : `; dependency files: ${step.dependencies.join(', ')}`

        const matching = step.matching === undefined ? '' : `; matching files: ${step.matching.join(', ')}`

        return `${step.outcome ?? 'waiting for approval of'} ${step.branch} at ${step.commit}${files}${matching}`
    }

    if (step.outcome === undefined) {
        return 'in progress'
    }

    if (step.stage === 'script' && step.outcome === 'failed') {
        return `failed; ${step.exitCode === undefined ? 'timed out' : `exit code: ${step.exitCode}`}`
    }

    const failing = step.failing === undefined ? '' : `; failing: ${step.failing}`

    return `${step.commit === undefined ? step.outcome : `${step.outcome} at ${step.commit}`}${failing}`
}

export const showWorkflowRun = Effect.fnUntraced(function* (id: string) {
    const found = yield* loadWorkflowRun(id)

    return Option.map(found, ({ record, status }) => ({
        lines: [
            `run: ${id}`,
            'stage: workflow',
            `workflow: ${record.workflow}`,
            `status: ${status}`,
            `base: ${record.base}`,
            ...record.steps.map(
                (step, index) =>
                    `step ${index + 1}: ${step.step} (${step.stage}) ${describeStepRecord(step)}${step.namespace === undefined ? '' : `; history: git log refs/loopfab/runs/${step.namespace}/${id}`}`,
            ),
            ...(record.end === undefined ? [] : [`end: ${record.end}`]),
        ],
        steps: record.steps,
        outcome: record.end ?? (record.steps.length === 0 ? 'starting' : `at ${record.steps.at(-1)?.step}`),
    }))
})
