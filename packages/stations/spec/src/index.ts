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
    runCheck,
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
import type { RunProgress } from './journal.ts'
import type { SpecCheck, SpecInput, SpecOutcome } from './model.ts'
import { reviewWorkspace, runReview, validReviewers } from './review.ts'

export { loadRun } from './journal.ts'
export type { RecordedRun } from './journal.ts'
export type { SpecCheck, SpecInput, SpecOutcome } from './model.ts'

const DRAFT_DIRECTORY = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[^/\0]+(?:\/[^/\0]+)*$/s

const MAX_FEEDBACK_BYTES = 64 * 1024

const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0

const inputFailure = (operation: string, detail?: string) =>
    detail === undefined
        ? new StageFailure({ phase: 'input', operation })
        : stageFailure('input', operation, { detail })

export const runSpec = Effect.fn('spec.run')(function* (request: SpecInput) {
    const workItem = yield* Schema.decodeUnknownEffect(WorkItem)(request.workItem, { onExcessProperty: 'error' }).pipe(
        Effect.mapError(() => inputFailure('decode-work-item')),
    )
    const input = { ...request, workItem }

    if (!COMMIT_ID.test(input.base)) {
        return yield* inputFailure('resolve-base')
    }

    if (!Number.isFinite(input.checkTimeoutMs) || input.checkTimeoutMs <= 0) {
        return yield* inputFailure('validate-check')
    }

    if (!isCount(input.maxRepairs)) {
        return yield* inputFailure('validate-repairs')
    }

    const policy: InterviewPolicy = {
        maxRounds: input.maxQuestionRounds,
        whenToAsk:
            'If the issue leaves scope, behaviour or naming open and the repository does not settle it, ask the user before you draft.',
        withoutQuestions: 'Decide open points yourself and record each assumption in the spec.',
    }
    yield* validateInterview(policy, input.answers)

    if (
        Option.isSome(input.feedback) &&
        (input.feedback.value.trim() === '' || Buffer.byteLength(input.feedback.value) > MAX_FEEDBACK_BYTES)
    ) {
        return yield* inputFailure('validate-feedback', `feedback must hold 1 to ${MAX_FEEDBACK_BYTES} bytes`)
    }

    const spec = yield* Spec
    const draft = Option.match(input.feedback, {
        onNone: () => spec.draft(workItem),
        onSome: (feedback) => spec.revise(workItem, feedback),
    })
    const reviewers = draft.reviewers ?? []

    if (!DRAFT_DIRECTORY.test(draft.directory)) {
        return yield* inputFailure('validate-draft', `the spec framework named an unsafe directory ${draft.directory}`)
    }

    if (!validReviewers(reviewers)) {
        return yield* inputFailure('validate-reviewers', 'reviewers need unique, valid identifiers')
    }

    const repository = resolve(input.repository)

    if (Option.isSome(input.feedback)) {
        if (draft.directory !== spec.draft(workItem).directory) {
            return yield* inputFailure('validate-revision', `a revision must stay in ${spec.draft(workItem).directory}`)
        }

        const existing = yield* git(
            'input',
            repository,
            'validate-revision',
            ['ls-tree', '-d', '--full-tree', input.base, '--', draft.directory],
            { env: { GIT_LITERAL_PATHSPECS: '1' } },
        )

        if (existing.length === 0) {
            return yield* inputFailure('validate-revision', `${draft.directory} is not in the base ${input.base}`)
        }
    }

    const issue = issueDigest(workItem.body)
    const feedback = Option.map(input.feedback, issueDigest)
    const recorded = yield* loadRun(workItem.id)

    if (Option.isSome(recorded)) {
        const run = recorded.value

        if (run.status === 'finished') {
            return yield* inputFailure('resume-run', `run ${workItem.id} has already finished`)
        }

        if (run.base !== input.base) {
            return yield* inputFailure('resume-run', `run ${workItem.id} started from ${run.base}`)
        }

        if (run.issue !== issue) {
            return yield* inputFailure('resume-run', `the issue of run ${workItem.id} changed`)
        }

        if (Option.getOrUndefined(run.feedback) !== Option.getOrUndefined(feedback)) {
            return yield* inputFailure('resume-run', `the feedback of run ${workItem.id} changed`)
        }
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
            pending: Option.none(),
            reviewing: false,
            interview: emptyInterview,
            checkpoint: Option.none(),
            session: Option.none(),
        }),
        onSome: (run) => run,
    })
    const withProtocol = (prompt: string) => withInterview(policy, progress.interview, prompt)
    const ended = <Disposition extends object>(disposition: Disposition) =>
        ({
            id: workItem.id,
            base: input.base,
            checks: progress.checks,
            reviews: progress.reviews,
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
        progress = { ...progress, interview: answering.interview, pending: Option.some(answering.prompt) }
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
        progress = { ...progress, pending: Option.some(withProtocol(repair)) }
        yield* save('running', progress)

        return { _tag: 'repair' } as const
    })

    const review = Effect.fnUntraced(function* (
        session: Session,
        directory: string,
        source: string,
        tree: string,
        commit: string,
    ) {
        if (reviewers.length === 0) {
            return yield* publish(source, tree)
        }

        const reviews = progress.reviews.filter(
            (recorded) => recorded.tree === tree && reviewers.some(({ id }) => id === recorded.reviewer),
        )
        const missing = reviewers.filter(({ id }) => reviews.every((recorded) => recorded.reviewer !== id))

        if (missing.length > 0) {
            const workspace = yield* reviewWorkspace(input, directory, source, tree)

            for (const reviewer of missing) {
                const reviewed = yield* runReview(input, directory, workspace, tree, reviewer)

                if (reviewed._tag === 'quota') {
                    yield* keep(session, source, Option.some(commit))
                    progress = { ...progress, pending: Option.none(), reviewing: true }

                    return reviewed
                }

                if (reviewed._tag === 'agent-error') {
                    return reviewed
                }

                reviews.push(reviewed.review)
                progress = { ...progress, reviews: [...progress.reviews, reviewed.review] }
            }
        }

        if (reviews.some((recorded) => recorded.result._tag === 'incomplete')) {
            return { _tag: 'review-failed' } as const
        }

        const findings = reviews.flatMap(({ reviewer, result }) =>
            result._tag === 'complete'
                ? result.findings
                      .filter(({ severity }) => severity !== 'nit')
                      .map((finding) => ({ reviewer, ...finding }))
                : [],
        )

        if (findings.length === 0) {
            return yield* publish(source, tree)
        }

        if (progress.checks.length > input.maxRepairs) {
            return { _tag: 'review-failed' } as const
        }

        const repair = [
            `Resolve the following Goldfish findings in ${draft.directory}. Do not implement the change or change agreed scope without a user decision.`,
            ...findings.map(
                ({ reviewer, severity, location, message }) => `- [${severity}; ${reviewer}] ${location}: ${message}`,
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
            return { _tag: 'review-failed' } as const
        }

        yield* keep(session, source, Option.some(commit))
        progress = {
            ...progress,
            pending: Option.some(repair),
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
                    yield* keep(session, source, commit)
                    progress = {
                        ...progress,
                        pending: Option.none(),
                        interview: { ...progress.interview, pending: Option.some(collected.questions) },
                    }

                    return { _tag: 'questions', questions: collected.questions } as const
                }

                if (Option.isNone(commit)) {
                    return { _tag: 'no-changes' } as const
                }

                const selected = yield* selectDraft(directory, source, input.base, commit.value, draft.directory)

                if (selected._tag !== 'selected') {
                    return selected
                }

                const result = yield* runCheck(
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
                )
                const check: SpecCheck = { ...result, problems: yield* problemsOf(result) }
                progress = { ...progress, checks: [...progress.checks, check] }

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
                progress = { ...progress, reviewing: false }
                const directory = yield* scratchDirectory
                const source = yield* seedSource(directory, repository, input.base, Option.some(checkpoint))
                const selected = yield* selectDraft(directory, source, input.base, checkpoint, draft.directory)

                if (selected._tag !== 'selected') {
                    return selected
                }

                return yield* review(session, directory, source, selected.tree, checkpoint)
            }),
        )

    const run = Effect.gen(function* () {
        const directory = yield* scratchDirectory
        const source = yield* seedSource(directory, repository, input.base, progress.checkpoint)
        const session = yield* openSession(input, source, progress.checkpoint, progress.session)
        const next = () => Option.getOrElse(progress.pending, () => withProtocol(draft.prompt))
        let outcome =
            progress.reviewing && Option.isSome(progress.checkpoint)
                ? yield* resumeReview(session, progress.checkpoint.value)
                : yield* attempt(session, next(), false)

        while (outcome._tag === 'repair' || outcome._tag === 'correct') {
            outcome = yield* attempt(session, next(), outcome._tag === 'correct')
        }

        const result: SpecOutcome = ended(outcome)

        if (result._tag === 'quota' || result._tag === 'questions') {
            yield* save('paused', progress, Option.some(result))
        } else {
            progress = { ...progress, pending: Option.none() }
            yield* save('finished', progress, Option.some(result))
        }

        return result
    })

    return yield* Effect.scoped(run)
})
