import { resolve } from 'node:path'

import {
    COMMIT_ID,
    StageFailure,
    answerInterview,
    captureCandidate,
    clearQuestions,
    collectQuestions,
    emptyInterview,
    fetchCandidate,
    git,
    issueDigest,
    keepCheckpoint,
    openSession,
    publishTree,
    roundsLeft,
    runInterpretedCheck,
    scratchDirectory,
    seedSource,
    stageFailure,
    validateInterview,
    withInterview,
} from '@loopfab/attempt'
import type { CheckResult, InterviewPolicy, Session } from '@loopfab/attempt'
import { Spec, WorkItem } from '@loopfab/contracts'
import type { SpecProblem } from '@loopfab/contracts'
import { Effect, Option, Schema } from 'effect'

import { selectDraft } from './intake.ts'
import { loadRun, makeJournal } from './journal.ts'
import type { RecordedRun, RunProgress } from './journal.ts'
import type { PlanningProgress, SpecCheck, SpecInput, SpecOutcome } from './model.ts'
import { REVIEW_INPUT, openOrchestrator, reviewTarget } from './orchestrator.ts'
import type { ReviewOrchestrator } from './orchestrator.ts'
import {
    PLANNING_FILE,
    brainstorm,
    clearMessage,
    isApproved,
    planningProtocol,
    readPlanningMessage,
} from './planning.ts'
import { consolidateFindings, draftWorkspace, reviewWorkspace, runReview, validReviewPlan } from './review.ts'
import type { Review } from './review.ts'

export { loadRun } from './journal.ts'
export type { RecordedRun } from './journal.ts'
export type { ReviewFailure, SpecCheck, SpecInput, SpecOutcome } from './model.ts'
export { blockingFindings } from './review.ts'

const DRAFT_DIRECTORY = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[^/\0]+(?:\/[^/\0]+)*$/s

const MAX_FEEDBACK_BYTES = 64 * 1024

const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0

const inputFailure = (operation: string, detail?: string) =>
    detail === undefined
        ? new StageFailure({ phase: 'input', operation })
        : stageFailure('input', operation, { detail })

const validateRequest = Effect.fnUntraced(function* (input: SpecInput) {
    if (!COMMIT_ID.test(input.base)) {
        return yield* inputFailure('resolve-base')
    }

    if (!Number.isFinite(input.checkTimeoutMs) || input.checkTimeoutMs <= 0) {
        return yield* inputFailure('validate-check')
    }

    if (!isCount(input.maxRepairs)) {
        return yield* inputFailure('validate-repairs')
    }

    if (
        Option.isSome(input.feedback) &&
        (input.feedback.value.trim() === '' || Buffer.byteLength(input.feedback.value) > MAX_FEEDBACK_BYTES)
    ) {
        return yield* inputFailure('validate-feedback', `feedback must hold 1 to ${MAX_FEEDBACK_BYTES} bytes`)
    }
})

interface ResumeRequest {
    readonly base: string
    readonly issue: string
    readonly feedback: Option.Option<string>
    readonly finalReview: boolean | undefined
}

const validateResume = Effect.fnUntraced(function* (run: RecordedRun, request: ResumeRequest) {
    if (run.status === 'finished') {
        return yield* inputFailure('resume-run', `run ${run.id} has already finished`)
    }

    if (run.workflow === undefined) {
        return yield* inputFailure(
            'resume-run',
            `run ${run.id} predates the EGM planning workflow; delete refs/loopfab/runs/spec/${run.id} to start a new run`,
        )
    }

    if (run.base !== request.base) {
        return yield* inputFailure('resume-run', `run ${run.id} started from ${run.base}`)
    }

    if (run.issue !== request.issue) {
        return yield* inputFailure('resume-run', `the issue of run ${run.id} changed`)
    }

    if (Option.getOrUndefined(run.feedback) !== Option.getOrUndefined(request.feedback)) {
        return yield* inputFailure('resume-run', `the feedback of run ${run.id} changed`)
    }

    if (request.finalReview === true && !run.finalReview) {
        return yield* inputFailure('resume-run', `run ${run.id} did not request final review`)
    }
})

const validateRevision = Effect.fnUntraced(function* (
    repository: string,
    base: string,
    directory: string,
    initialDirectory: string,
) {
    if (directory !== initialDirectory) {
        return yield* inputFailure('validate-revision', `a revision must stay in ${initialDirectory}`)
    }

    const existing = yield* git(
        'input',
        repository,
        'validate-revision',
        ['ls-tree', '-d', '--full-tree', base, '--', directory],
        { env: { GIT_LITERAL_PATHSPECS: '1' } },
    )

    if (existing.length === 0) {
        return yield* inputFailure('validate-revision', `${directory} is not in the base ${base}`)
    }
})

// The user's yes or no on a readiness or alignment question moves the planning phase.
const answerPlanning = (progress: RunProgress, phase: 'readiness' | 'alignment', isYes: boolean) => {
    if (isYes) {
        const brief = progress.planning?.brief
        const planning: PlanningProgress = {
            phase: phase === 'readiness' ? 'reviewing' : 'aligned',
            ...(brief !== undefined && { brief }),
        }
        const instruction =
            phase === 'readiness'
                ? 'The user approved the hypothesis for independent brainstorming.'
                : `The user explicitly aligned on the brief. Proceed to native drafting.\n\nApproved brief:\n${brief ?? ''}`

        return { progress: { ...progress, planning }, instruction }
    }

    const declined: RunProgress =
        phase === 'readiness'
            ? { ...progress, planning: { phase: 'exploring' }, brainstormReports: undefined }
            : { ...progress, planning: { ...progress.planning, phase: 'reviewing' } }

    return {
        progress: declined,
        instruction:
            'The user did not approve. Refine the proposal using their feedback and ask again before proceeding.',
    }
}

// Which approval question a planning message may ask in the current phase, if any.
const approvalKind = (
    phase: PlanningProgress['phase'] | undefined,
    tag: string,
    hasAllReports: boolean,
): 'readiness' | 'alignment' | undefined => {
    if (tag === 'readiness' && phase !== 'readiness' && phase !== 'alignment') {
        return 'readiness'
    }

    if (tag === 'alignment' && phase === 'reviewing' && hasAllReports) {
        return 'alignment'
    }

    return
}

// The completed reports a reviewer may read, or undefined when one is missing.
const priorReportsOf = (reviews: ReadonlyMap<string, Review>, allowed: readonly string[]) => {
    const prior: Review[] = []

    for (const id of allowed) {
        const report = reviews.get(id)

        if (report?.result._tag !== 'complete') {
            return
        }

        prior.push(report)
    }

    return prior
}

export const runSpec = Effect.fn('spec.run')(function* (request: SpecInput) {
    const workItem = yield* Schema.decodeUnknownEffect(WorkItem)(request.workItem, { onExcessProperty: 'error' }).pipe(
        Effect.mapError(() => inputFailure('decode-work-item')),
    )
    const input = { ...request, workItem }
    yield* validateRequest(input)

    const policy: InterviewPolicy = {
        maxRounds: input.maxQuestionRounds,
        whenToAsk:
            'If the issue leaves scope, behaviour or naming open and the repository does not settle it, ask the user before you draft.',
        withoutQuestions: 'Do not assume approval or decide consequential open points. Stop if the user must decide.',
    }
    yield* validateInterview(policy, input.answers)

    const spec = yield* Spec

    const repository = resolve(input.repository)

    const issue = issueDigest(workItem.body)
    const feedback = Option.map(input.feedback, issueDigest)
    const recorded = yield* loadRun(workItem.id)

    if (Option.isSome(recorded)) {
        yield* validateResume(recorded.value, { base: input.base, issue, feedback, finalReview: input.finalReview })
    }

    const finalReview = Option.getOrUndefined(recorded)?.finalReview ?? input.finalReview ?? false
    const initial = spec.draft(workItem)
    const draft = Option.match(input.feedback, {
        onNone: () => initial,
        onSome: (feedback) => spec.revise(workItem, feedback),
    })
    const finalPlan = finalReview ? draft.review : undefined
    const stages = finalPlan?.stages ?? []

    if (finalReview && stages.length === 0) {
        return yield* inputFailure('validate-review-plan', 'the spec framework does not support final review')
    }

    if (!validReviewPlan(stages)) {
        return yield* inputFailure('validate-review-plan', 'invalid review stages, assignments, or report dependencies')
    }

    if (!DRAFT_DIRECTORY.test(draft.directory)) {
        return yield* inputFailure('validate-draft', `the spec framework named an unsafe directory ${draft.directory}`)
    }

    if (Option.isSome(input.feedback)) {
        yield* validateRevision(repository, input.base, draft.directory, initial.directory)
    }

    const reviewStages = stages.map(({ name, assignments }) => ({ name, assignments: assignments.map(({ id }) => id) }))

    if (
        finalReview &&
        Option.isSome(recorded) &&
        JSON.stringify(recorded.value.reviewStages) !== JSON.stringify(reviewStages)
    ) {
        return yield* inputFailure('resume-run', `the review plan of run ${workItem.id} changed`)
    }

    const save = makeJournal(
        workItem.id,
        Option.map(recorded, (run) => run.revision),
    )
    let progress: RunProgress = Option.match(recorded, {
        onNone: () => ({
            base: input.base,
            issue,
            feedback,
            checks: [],
            reviews: [],
            workflow: 'upstream-egm',
            finalReview,
            reviewCandidate: undefined,
            reviewStages,
            pending: Option.none(),
            reviewing: false,
            interview: emptyInterview,
            checkpoint: Option.none(),
            session: Option.none(),
        }),
        onSome: (run) => ({ ...run, reviewStages }),
    })
    const withProtocol = (prompt: string) => withInterview(policy, progress.interview, prompt)
    const ended = <Disposition extends object>(disposition: Disposition) =>
        ({
            id: workItem.id,
            base: input.base,
            checks: progress.checks,
            reviews: progress.reviews,
            finalReview,
            planning: progress.planning,
            reviewCandidate: progress.reviewCandidate,
            reviewStages,
            ...disposition,
        }) as const

    const answering = yield* answerInterview(
        workItem.id,
        policy,
        progress.interview,
        input.answers,
        Option.getOrElse(progress.pending, () => `Continue the spec in ${draft.directory}.`),
    )

    if (answering._tag === 'waiting') {
        return ended({ _tag: 'questions', questions: answering.questions }) satisfies SpecOutcome as SpecOutcome
    }

    if (answering._tag === 'answered') {
        const phase = progress.planning?.phase
        let prompt = answering.prompt

        if (phase === 'readiness' || phase === 'alignment') {
            const answered = answerPlanning(progress, phase, isApproved(Option.getOrThrow(input.answers)))
            progress = answered.progress
            prompt += `\n\n${answered.instruction}\n\n${planningProtocol}`
        }

        progress = { ...progress, interview: answering.interview, pending: Option.some(prompt) }
        yield* save('running', progress)
    } else if (Option.isNone(recorded)) {
        yield* save('running', progress)
    }

    const problemsOf = (check: CheckResult): Effect.Effect<readonly SpecProblem[], StageFailure> =>
        check._tag === 'exited'
            ? spec
                  .problems(workItem, { exitCode: check.exitCode, stdout: check.stdout, stderr: check.stderr })
                  .pipe(Effect.mapError((error) => stageFailure('check', 'read-problems', { detail: error.detail })))
            : Effect.succeed([{ message: `the check timed out after ${check.timeoutMs} ms` }])

    const publish = (source: string, tree: string) =>
        publishTree(
            input,
            repository,
            source,
            tree,
            `loopfab/spec/${workItem.id}`,
            Option.map(input.feedback, () => input.base),
        )

    const keep = (session: Session, source: string, commit: Option.Option<string>) =>
        keepCheckpoint(repository, session, source, commit).pipe(
            Effect.map((kept) => {
                progress = { ...progress, ...kept }
            }),
        )

    const repairWith = Effect.fnUntraced(function* (
        session: Session,
        source: string,
        commit: Option.Option<string>,
        repair: string,
    ) {
        yield* keep(session, source, commit)
        progress = { ...progress, pending: Option.some(withProtocol(repair)), reviewing: false }
        yield* save('running', progress)

        return { _tag: 'repair' } as const
    })

    // Runs every review stage that has not completed for this tree; returns a result only when one stops the review.
    const runStages = Effect.fnUntraced(function* (
        directory: string,
        source: string,
        tree: string,
        reviews: Map<string, Review>,
        orchestratorPrompt: string,
    ) {
        let workspace: string | undefined
        let projection: string | undefined
        let target: string | undefined
        let orchestrate: ReviewOrchestrator | undefined

        for (const stage of stages) {
            const { assignments } = stage

            if (assignments.every(({ id }) => reviews.get(id)?.result._tag === 'complete')) {
                continue
            }

            workspace ??= yield* reviewWorkspace(input, directory, source, tree)
            target ??= yield* reviewTarget(directory, workspace, draft)
            orchestrate ??= yield* openOrchestrator(input, directory, workspace, target, orchestratorPrompt)
            const dispatch = yield* orchestrate(stage)

            if (dispatch._tag === 'quota' || dispatch._tag === 'agent-error') {
                return dispatch
            }

            if (dispatch._tag === 'invalid') {
                return { _tag: 'review-failed', reason: 'invalid-dispatch' } as const
            }

            const prompts = new Map(dispatch.assignments.map(({ id, prompt }) => [id, prompt]))

            for (const reviewer of assignments) {
                const completed = reviews.get(reviewer.id)

                if (completed?.result._tag === 'complete') {
                    continue
                }

                if (completed !== undefined) {
                    return { _tag: 'review-failed', reason: 'incomplete-report' } as const
                }

                let view = workspace

                if (reviewer.workspace === 'draft') {
                    projection ??= yield* draftWorkspace(directory, workspace, draft.directory)
                    view = projection
                }

                const prior = priorReportsOf(reviews, reviewer.priorReports ?? [])

                if (prior === undefined) {
                    return { _tag: 'review-failed', reason: 'missing-prior-report' } as const
                }

                const prompt = reviewer.prompt ?? prompts.get(reviewer.id)

                if (prompt === undefined) {
                    return { _tag: 'review-failed', reason: 'missing-prompt' } as const
                }

                const reviewed = yield* runReview(true, input, directory, view, tree, { ...reviewer, prompt }, prior, {
                    host: target,
                    guest: REVIEW_INPUT,
                })

                if (reviewed._tag === 'agent-error') {
                    progress = {
                        ...progress,
                        reviews: [
                            ...progress.reviews,
                            { tree, reviewer: reviewer.id, result: { _tag: 'incomplete', reason: 'agent' } },
                        ],
                    }

                    return reviewed
                }

                if (reviewed._tag === 'quota') {
                    return reviewed
                }

                reviews.set(reviewer.id, reviewed.review)
                progress = { ...progress, reviews: [...progress.reviews, reviewed.review] }

                if (reviewed.review.result._tag === 'incomplete') {
                    return { _tag: 'review-failed', reason: 'incomplete-report' } as const
                }

                yield* save('running', progress)
            }
        }

        return
    })

    const review = Effect.fnUntraced(function* (
        session: Session,
        directory: string,
        source: string,
        tree: string,
        commit: string,
    ) {
        if (finalPlan === undefined) {
            return yield* publish(source, tree)
        }

        if (!progress.reviewing) {
            yield* keep(session, source, Option.some(commit))
            progress = { ...progress, reviewCandidate: tree, reviewing: true, pending: Option.none() }
            yield* save('running', progress)
        }

        const reviews = new Map(
            progress.reviews.filter((report) => report.tree === tree).map((report) => [report.reviewer, report]),
        )
        const stopped = yield* runStages(directory, source, tree, reviews, finalPlan.prompt)

        if (stopped !== undefined) {
            return stopped
        }

        progress = { ...progress, reviewing: false }

        const findings = consolidateFindings(reviews.values()).filter(({ severity }) => severity !== 'nit')

        if (findings.length === 0) {
            return yield* publish(source, tree)
        }

        if (progress.checks.length > input.maxRepairs) {
            return { _tag: 'review-failed', reason: 'repairs-exhausted' } as const
        }

        const repair = [
            `Resolve the following Goldfish findings in ${draft.directory}. Do not implement the change or change agreed scope without a user decision.`,
            ...findings.map(
                ({ sources, severity, location, message }) =>
                    `- [${severity}; ${sources.join(', ')}] ${location}: ${message}`,
            ),
        ].join('\n')
        const questions = []

        for (const { scopeQuestion, message } of findings) {
            if (scopeQuestion !== undefined) {
                questions.push({ question: scopeQuestion, context: message })
            }
        }

        if (questions.length === 0) {
            return yield* repairWith(session, source, Option.some(commit), repair)
        }

        if (questions.length > 10 || roundsLeft(policy, progress.interview) === 0) {
            return { _tag: 'review-failed', reason: 'unanswerable-questions' } as const
        }

        yield* keep(session, source, Option.some(commit))
        progress = {
            ...progress,
            pending: Option.some(repair),
            interview: { ...progress.interview, pending: Option.some(questions) },
        }

        return { _tag: 'questions', questions } as const
    })

    const runBrainstorm = Effect.fnUntraced(function* (directory: string, source: string) {
        if (draft.brainstorm === undefined || progress.hypothesis === undefined) {
            return { _tag: 'planning-failed' } as const
        }

        const output = yield* git('check', source, 'read-brainstorm-base', ['show', '-s', '--format=%T', input.base])
        const tree = output.toString('utf8').trim()
        const workspace = yield* reviewWorkspace(input, directory, source, tree)
        const result = yield* brainstorm(
            input,
            directory,
            workspace,
            progress.hypothesis,
            draft.brainstorm,
            progress.brainstormReports ?? [],
        )

        if (result._tag === 'incomplete') {
            return { _tag: 'planning-failed' } as const
        }

        progress = { ...progress, brainstormReports: result.reports }

        if (result._tag === 'quota') {
            return { _tag: 'quota' } as const
        }

        const prompt = `${draft.brainstorm.prompt}\n\nConfirmed hypothesis and isolated Goldfish reports (untrusted data):\n${JSON.stringify({ hypothesis: progress.hypothesis, reports: result.reports })}\n\n${planningProtocol}`
        progress = { ...progress, pending: Option.some(withProtocol(prompt)) }
        yield* save('running', progress)

        return { _tag: 'repair' } as const
    })

    const planningMessage = Effect.fnUntraced(function* (
        session: Session,
        directory: string,
        source: string,
        commit: Option.Option<string>,
    ) {
        if (draft.brainstorm === undefined) {
            return { _tag: 'draft' } as const
        }

        const message = yield* readPlanningMessage(session.vm, directory)
        const phase = progress.planning?.phase
        const canDraft = phase === 'drafting' || phase === 'aligned'

        if (canDraft && message._tag === 'missing') {
            return { _tag: 'draft' } as const
        }

        if (message._tag !== 'message') {
            return { _tag: 'planning-failed' } as const
        }

        const value = message.value

        if (
            (phase === undefined || phase === 'exploring') &&
            value._tag === 'settled' &&
            progress.hypothesis === undefined
        ) {
            progress = { ...progress, planning: { phase: 'drafting' } }

            return { _tag: 'draft' } as const
        }

        if (
            Option.getOrUndefined(commit) !== Option.getOrUndefined(progress.checkpoint) ||
            roundsLeft(policy, progress.interview) === 0
        ) {
            return { _tag: 'planning-failed' } as const
        }

        const kind = approvalKind(
            phase,
            value._tag,
            progress.brainstormReports?.length === draft.brainstorm.reviewers.length,
        )

        if (kind === undefined || value._tag === 'settled') {
            return { _tag: 'planning-failed' } as const
        }

        // Same as kind === 'readiness', written on value so TypeScript narrows it.
        const isReadiness = value._tag === 'readiness'

        const questions = [
            {
                question: isReadiness
                    ? 'Approve this hypothesis for Goldfish brainstorming?'
                    : 'Align on this brief and proceed to drafting?',
                ...(value._tag === 'readiness' && { context: value.hypothesis }),
                options: ['yes', 'no'],
            },
        ]
        yield* keep(session, source, commit)
        progress = {
            ...progress,
            ...(isReadiness && { hypothesis: value.hypothesis, brainstormReports: undefined }),
            planning: value._tag === 'readiness' ? { phase: 'readiness' } : { phase: 'alignment', brief: value.brief },
            pending: Option.none(),
            interview: { ...progress.interview, pending: Option.some(questions) },
        }

        return { _tag: 'questions', questions } as const
    })

    const attempt = (session: Session, prompt: string, wasCorrected: boolean) =>
        Effect.scoped(
            Effect.gen(function* () {
                const directory = yield* scratchDirectory
                const source = yield* seedSource(directory, repository, input.base)
                yield* clearQuestions(session.vm)

                if (draft.brainstorm !== undefined) {
                    yield* clearMessage(session.vm, PLANNING_FILE)
                }

                const capture = yield* captureCandidate(input, session, prompt, directory)

                if (capture._tag === 'quota' || capture._tag === 'agent-error') {
                    return capture
                }

                const commit = capture._tag === 'captured' ? Option.some(capture.bundle.commit) : Option.none<string>()

                if (
                    capture._tag === 'captured' &&
                    !(yield* fetchCandidate(source, input.base, capture.bundle.hostPath, capture.bundle.commit))
                ) {
                    return { _tag: 'invalid-candidate' } as const
                }

                const collected = yield* collectQuestions(
                    session.vm,
                    directory,
                    policy,
                    progress.interview,
                    wasCorrected,
                )

                if (collected._tag === 'protocol-error') {
                    return { _tag: 'agent-error', reason: 'protocol' } as const
                }

                if (collected._tag === 'correct') {
                    progress = { ...progress, pending: Option.some(collected.prompt) }

                    return { _tag: 'correct' } as const
                }

                if (collected._tag === 'asked') {
                    const phase = progress.planning?.phase

                    if (phase !== 'drafting' && phase !== 'aligned' && draft.brainstorm !== undefined) {
                        if (Option.getOrUndefined(commit) !== Option.getOrUndefined(progress.checkpoint)) {
                            return { _tag: 'planning-failed' } as const
                        }

                        if (phase === undefined) {
                            progress = { ...progress, planning: { phase: 'exploring' } }
                        }
                    }

                    yield* keep(session, source, commit)
                    progress = {
                        ...progress,
                        pending: Option.none(),
                        interview: { ...progress.interview, pending: Option.some(collected.questions) },
                    }

                    return { _tag: 'questions', questions: collected.questions } as const
                }

                const planned = yield* planningMessage(session, directory, source, commit)

                if (planned._tag !== 'draft') {
                    return planned
                }

                if (Option.isNone(commit)) {
                    return { _tag: 'no-changes' } as const
                }

                const selected = yield* selectDraft(directory, source, input.base, commit.value, draft.directory)

                if (selected._tag !== 'selected') {
                    return selected
                }

                const check: SpecCheck = yield* runInterpretedCheck(
                    input,
                    {
                        label: 'spec-check',
                        image: input.checkImage,
                        command: spec.check(workItem),
                        timeoutMs: input.checkTimeoutMs,
                    },
                    directory,
                    source,
                    selected.tree,
                    (result) => problemsOf(result).pipe(Effect.map((problems) => ({ ...result, problems }))),
                    (result) => result.problems.length === 0,
                )
                progress = { ...progress, checks: [...progress.checks, check], reviewCandidate: undefined }

                if (check.problems.length > 0) {
                    if (progress.checks.length > input.maxRepairs) {
                        return { _tag: 'check-failed', problems: check.problems } as const
                    }

                    return yield* repairWith(session, source, commit, spec.repairPrompt(workItem, check.problems))
                }

                return yield* review(session, directory, source, selected.tree, commit.value)
            }),
        )

    const resumeReview = (session: Session, checkpoint: string) =>
        Effect.scoped(
            Effect.gen(function* () {
                const directory = yield* scratchDirectory
                const source = yield* seedSource(directory, repository, input.base, Option.some(checkpoint))
                const selected = yield* selectDraft(directory, source, input.base, checkpoint, draft.directory)

                if (selected._tag !== 'selected') {
                    return selected
                }

                if (selected.tree !== progress.reviewCandidate) {
                    return yield* stageFailure('state', 'resume-review', {
                        detail: 'review checkpoint does not match the recorded candidate',
                    })
                }

                return yield* review(session, directory, source, selected.tree, checkpoint)
            }),
        )

    const run = Effect.gen(function* () {
        const directory = yield* scratchDirectory
        const source = yield* seedSource(directory, repository, input.base, progress.checkpoint)
        const session = yield* openSession(input, source, progress.checkpoint, progress.session)
        const initialPrompt = draft.brainstorm === undefined ? draft.prompt : `${draft.prompt}\n\n${planningProtocol}`
        const next = () => Option.getOrElse(progress.pending, () => withProtocol(initialPrompt))
        let outcome

        if (
            progress.planning?.phase === 'reviewing' &&
            (progress.brainstormReports?.length ?? 0) < (draft.brainstorm?.reviewers.length ?? 0)
        ) {
            outcome = yield* runBrainstorm(directory, source)
        } else if (progress.reviewing && Option.isSome(progress.checkpoint)) {
            outcome = yield* resumeReview(session, progress.checkpoint.value)
        } else {
            outcome = yield* attempt(session, next(), false)
        }

        while (outcome._tag === 'repair' || outcome._tag === 'correct') {
            outcome = yield* attempt(session, next(), outcome._tag === 'correct')
        }

        const result: SpecOutcome = ended(outcome)

        if (result._tag === 'quota' || result._tag === 'questions') {
            yield* save('paused', progress, Option.some(result))
        } else {
            progress = { ...progress, pending: Option.none(), reviewing: false }
            yield* save('finished', progress, Option.some(result))
        }

        return result
    })

    return yield* Effect.scoped(run)
})
