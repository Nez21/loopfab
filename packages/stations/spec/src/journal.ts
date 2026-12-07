import {
    CheckSummary,
    corruptRecord,
    loadRecord,
    makeRecordSaver,
    recordReader,
    recordWriter,
    summarizeCheck,
} from '@loopfab/attempt'
import type { Interview } from '@loopfab/attempt'
import { AgentErrorReason } from '@loopfab/contracts'
import type { AgentSession, RunStatus } from '@loopfab/contracts'
import { Effect, Option, Schema } from 'effect'

import { REVIEW_FAILURES } from './model.ts'
import type { PlanningProgress, ReviewStageProgress, SpecCheck, SpecOutcome } from './model.ts'
import { Review } from './review.ts'

const PROGRESS = 'progress.json'

const Problem = Schema.Struct({ path: Schema.optionalKey(Schema.String), message: Schema.String })

const Ended = Schema.Union([
    Schema.Struct({
        _tag: Schema.Literals([
            'quota',
            'no-changes',
            'invalid-candidate',
            'questions',
            'check-failed',
            'review-failed',
            'planning-failed',
            'branch-conflict',
        ]),
    }),
    Schema.Struct({
        _tag: Schema.Literal('agent-error'),
        reason: AgentErrorReason,
        exitCode: Schema.optionalKey(Schema.Int),
    }),
    Schema.Struct({ _tag: Schema.Literal('review-failed'), reason: Schema.Literals(REVIEW_FAILURES) }),
    Schema.Struct({ _tag: Schema.Literal('published'), branch: Schema.String, commit: Schema.String }),
])
type Ended = typeof Ended.Type

const ReviewStage = Schema.Struct({ name: Schema.NonEmptyString, assignments: Schema.Array(Schema.NonEmptyString) })
const Planning = Schema.Struct({
    phase: Schema.Literals(['exploring', 'drafting', 'readiness', 'reviewing', 'alignment', 'aligned']),
    brief: Schema.optionalKey(Schema.String),
})

const Progress = Schema.Struct({
    version: Schema.Literal(1),
    base: Schema.String,
    issue: Schema.String,
    feedback: Schema.optionalKey(Schema.String),
    checks: Schema.Array(CheckSummary),
    problems: Schema.Array(Schema.Array(Problem)),
    reviews: Schema.optionalKey(Schema.Array(Review)),
    workflow: Schema.optionalKey(Schema.Literal('upstream-egm')),
    finalReview: Schema.optionalKey(Schema.Boolean),
    planning: Schema.optionalKey(Planning),
    hypothesis: Schema.optionalKey(Schema.String),
    brainstormReports: Schema.optionalKey(Schema.Array(Review)),
    reviewMode: Schema.optionalKey(Schema.Literals(['default', 'full'])),
    reviewCandidate: Schema.optionalKey(Schema.String),
    reviewStages: Schema.optionalKey(Schema.Array(ReviewStage)),
    pending: Schema.NullOr(Schema.String),
    reviewing: Schema.Boolean,
    outcome: Schema.NullOr(Ended),
})

export interface RunProgress {
    readonly base: string
    readonly issue: string
    readonly feedback: Option.Option<string>
    readonly checks: readonly SpecCheck[]
    readonly reviews: readonly Review[]
    readonly workflow: 'upstream-egm' | undefined
    readonly finalReview: boolean
    readonly planning?: PlanningProgress
    readonly hypothesis?: string
    readonly brainstormReports?: readonly Review[]
    readonly reviewCandidate: string | undefined
    readonly reviewStages: readonly ReviewStageProgress[]
    readonly pending: Option.Option<string>
    readonly reviewing: boolean
    readonly interview: Interview
    readonly checkpoint: Option.Option<string>
    readonly session: Option.Option<AgentSession>
}

export interface RecordedRun extends RunProgress {
    readonly id: string
    readonly status: RunStatus
    readonly revision: string
    readonly outcome: Option.Option<SpecOutcome>
}

const ending = (outcome: SpecOutcome): Ended => {
    switch (outcome._tag) {
        case 'agent-error': {
            return {
                _tag: outcome._tag,
                reason: outcome.reason,
                ...(outcome.exitCode !== undefined && { exitCode: outcome.exitCode }),
            }
        }

        case 'published': {
            return { _tag: outcome._tag, branch: outcome.branch, commit: outcome.commit }
        }

        case 'review-failed': {
            return outcome.reason === undefined
                ? { _tag: outcome._tag }
                : { _tag: outcome._tag, reason: outcome.reason }
        }

        default: {
            return { _tag: outcome._tag }
        }
    }
}

const restore = (
    id: string,
    ended: Ended,
    progress: Pick<
        RunProgress,
        'base' | 'checks' | 'interview' | 'reviews' | 'finalReview' | 'planning' | 'reviewCandidate' | 'reviewStages'
    >,
): Option.Option<SpecOutcome> => {
    const { base, checks, reviews, finalReview, planning, reviewCandidate, reviewStages } = progress
    const context = { id, base, checks, reviews, finalReview, planning, reviewCandidate, reviewStages }

    if (ended._tag === 'questions') {
        return Option.map(progress.interview.pending, (questions) => ({
            _tag: 'questions' as const,
            questions,
            ...context,
        }))
    }

    if (ended._tag === 'check-failed') {
        const last = progress.checks.at(-1)

        return last === undefined
            ? Option.none()
            : Option.some({ _tag: 'check-failed' as const, problems: last.problems, ...context })
    }

    return Option.some({ ...ended, ...context } as SpecOutcome)
}

export const loadRun = Effect.fnUntraced(function* (id: string) {
    const stored = yield* loadRecord(id)

    if (Option.isNone(stored)) {
        return Option.none<RecordedRun>()
    }

    const { status, revision, checkpoint, files } = stored.value
    const reader = recordReader(id, files)
    const progress = yield* reader.json(PROGRESS, Progress)

    if (progress.problems.length !== progress.checks.length) {
        return yield* corruptRecord(id)
    }

    const results = yield* reader.checks(progress.checks)
    const recorded = {
        base: progress.base,
        issue: progress.issue,
        feedback: Option.fromUndefinedOr(progress.feedback),
        checks: results.map((check, index): SpecCheck => ({ ...check, problems: progress.problems[index] ?? [] })),
        reviews: progress.reviews ?? [],
        workflow: progress.workflow,
        finalReview: progress.finalReview ?? progress.reviewMode === 'full',
        planning: progress.planning,
        hypothesis: progress.hypothesis,
        brainstormReports: progress.brainstormReports,
        reviewCandidate:
            progress.workflow === undefined && progress.reviewMode === undefined
                ? progress.reviews?.at(-1)?.tree
                : progress.reviewCandidate,
        reviewStages:
            progress.reviewStages ??
            (progress.reviews?.length ? [{ name: 'Default', assignments: ['behavior', 'task-readiness'] }] : []),
        pending: Option.fromNullishOr(progress.pending),
        reviewing: progress.reviewing,
        interview: yield* reader.interview(),
    }
    const outcome = progress.outcome === null ? Option.none<SpecOutcome>() : restore(id, progress.outcome, recorded)

    if (progress.outcome !== null && Option.isNone(outcome)) {
        return yield* corruptRecord(id)
    }

    return Option.some<RecordedRun>({
        ...recorded,
        id,
        status,
        revision,
        outcome,
        checkpoint,
        session: reader.session(),
    })
})

export const makeJournal = (id: string, revision: Option.Option<string>) => {
    const save = makeRecordSaver(id, revision, 'spec')

    return (status: RunStatus, progress: RunProgress, outcome: Option.Option<SpecOutcome> = Option.none()) => {
        const writer = recordWriter()
        writer.json(PROGRESS, {
            version: 1,
            base: progress.base,
            issue: progress.issue,
            ...Option.match(progress.feedback, { onNone: () => ({}), onSome: (feedback) => ({ feedback }) }),
            checks: progress.checks.map((check) => summarizeCheck(check)),
            problems: progress.checks.map((check) => check.problems),
            reviews: progress.reviews,
            workflow: progress.workflow,
            finalReview: progress.finalReview,
            planning: progress.planning,
            hypothesis: progress.hypothesis,
            brainstormReports: progress.brainstormReports,
            reviewCandidate: progress.reviewCandidate,
            reviewStages: progress.reviewStages,
            pending: Option.getOrNull(progress.pending),
            reviewing: progress.reviewing,
            outcome: Option.getOrNull(Option.map(outcome, ending)),
        })
        writer.checks(progress.checks)
        writer.interview(progress.interview)
        writer.session(progress.session)

        return save(status, progress.checkpoint, writer.files)
    }
}
