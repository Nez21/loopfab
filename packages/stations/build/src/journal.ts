import {
    CheckSummary,
    corruptRecord,
    loadRecord,
    makeRecordSaver,
    recordReader,
    recordWriter,
    summarizeCheck,
} from '@loopfab/attempt'
import type { CheckResult } from '@loopfab/attempt'
import { AgentErrorReason } from '@loopfab/contracts'
import type { AgentSession, RunStatus } from '@loopfab/contracts'
import { Effect, Option, Schema } from 'effect'

import type { BuildCandidate, BuildOutcome } from './model.ts'

const PROGRESS = 'progress.json'

const Ended = Schema.Union([
    Schema.Struct({
        _tag: Schema.Literals(['quota', 'no-changes', 'invalid-candidate', 'check-failed', 'branch-conflict']),
    }),
    Schema.Struct({
        _tag: Schema.Literal('agent-error'),
        reason: AgentErrorReason,
        exitCode: Schema.optionalKey(Schema.Int),
    }),
    Schema.Struct({ _tag: Schema.Literal('gate-changed'), path: Schema.String }),
    Schema.Struct({ _tag: Schema.Literal('published'), branch: Schema.String, commit: Schema.String }),
])
type Ended = typeof Ended.Type

const Progress = Schema.Struct({
    version: Schema.Literal(1),
    base: Schema.String,
    issue: Schema.String,
    checks: Schema.Array(CheckSummary),
    pending: Schema.NullOr(Schema.String),
    candidates: Schema.optionalKey(
        Schema.Array(
            Schema.Struct({
                commit: Schema.String,
                changedTests: Schema.Array(Schema.String),
                dependencyFiles: Schema.optionalKey(Schema.Array(Schema.String)),
                disputes: Schema.optionalKey(Schema.String),
            }),
        ),
    ),
    testRepairs: Schema.optionalKey(Schema.Int),
    outcome: Schema.NullOr(Ended),
})

export interface RecordedRun {
    readonly id: string
    readonly status: RunStatus
    readonly revision: string
    readonly base: string
    readonly issue: string
    readonly checks: readonly CheckResult[]
    readonly candidates: readonly BuildCandidate[]
    readonly pending: Option.Option<string>
    readonly outcome: Option.Option<BuildOutcome>
    readonly checkpoint: Option.Option<string>
    readonly session: Option.Option<AgentSession>
}

export interface RunProgress {
    readonly base: string
    readonly issue: string
    readonly checks: readonly CheckResult[]
    readonly candidates: readonly BuildCandidate[]
    readonly pending: Option.Option<string>
    readonly checkpoint: Option.Option<string>
    readonly session: Option.Option<AgentSession>
}

export const candidateReference = (id: string, commit: string) => `refs/loopfab/candidates/build/${id}/${commit}`

const ending = (outcome: BuildOutcome): Ended => {
    switch (outcome._tag) {
        case 'agent-error': {
            return {
                _tag: outcome._tag,
                reason: outcome.reason,
                ...(outcome.exitCode !== undefined && { exitCode: outcome.exitCode }),
            }
        }

        case 'gate-changed': {
            return { _tag: outcome._tag, path: outcome.path }
        }

        case 'published': {
            return { _tag: outcome._tag, branch: outcome.branch, commit: outcome.commit }
        }

        default: {
            return { _tag: outcome._tag }
        }
    }
}

const publishedFields = (candidate: BuildCandidate | undefined) => ({
    dependencyFiles: candidate?.dependencyFiles ?? [],
    ...(candidate?.disputes !== undefined && { disputes: candidate.disputes }),
})

export const loadRun = Effect.fnUntraced(function* (id: string) {
    const stored = yield* loadRecord(id)

    if (Option.isNone(stored)) {
        return Option.none<RecordedRun>()
    }

    const { status, revision, checkpoint, files } = stored.value
    const reader = recordReader(id, files)
    const progress = yield* reader.json(PROGRESS, Progress)
    const checks = yield* reader.checks(progress.checks)
    const last = checks.at(-1)
    const candidates = (progress.candidates ?? []).map(({ commit, changedTests, dependencyFiles, disputes }) => ({
        commit,
        ref: candidateReference(id, commit),
        changedTests,
        dependencyFiles: dependencyFiles ?? [],
        ...(disputes !== undefined && { disputes }),
    }))
    let outcome = Option.none<BuildOutcome>()

    if (progress.outcome !== null) {
        const requiresCheck = ['check-failed', 'branch-conflict', 'published'].includes(progress.outcome._tag)

        if (requiresCheck && last === undefined) {
            return yield* corruptRecord(id)
        }

        outcome = Option.some({
            ...progress.outcome,
            ...(requiresCheck && { check: last }),
            ...(progress.outcome._tag === 'published' && publishedFields(candidates.at(-1))),
            id,
            base: progress.base,
            checks,
            candidates,
        } as BuildOutcome)
    }

    return Option.some<RecordedRun>({
        id,
        status,
        revision,
        base: progress.base,
        issue: progress.issue,
        checks,
        candidates,
        pending: Option.fromNullishOr(progress.pending),
        outcome,
        checkpoint,
        session: reader.session(),
    })
})

export const makeJournal = (id: string, revision: Option.Option<string>) => {
    const save = makeRecordSaver(id, revision, 'build')

    return (status: RunStatus, progress: RunProgress, outcome: Option.Option<BuildOutcome> = Option.none()) => {
        const writer = recordWriter()
        writer.json(PROGRESS, {
            version: 1,
            base: progress.base,
            issue: progress.issue,
            checks: progress.checks.map((check) => summarizeCheck(check)),
            pending: Option.getOrNull(progress.pending),
            candidates: progress.candidates.map(({ commit, changedTests, dependencyFiles, disputes }) => ({
                commit,
                changedTests,
                dependencyFiles,
                ...(disputes !== undefined && { disputes }),
            })),
            outcome: Option.getOrNull(Option.map(outcome, ending)),
        })
        writer.checks(progress.checks)
        writer.session(progress.session)

        return save(status, progress.checkpoint, writer.files)
    }
}
