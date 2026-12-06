import { createHash } from 'node:crypto'

import { AgentErrorReason, RunState } from '@loopfab/contracts'
import type { AgentSession, RunStatus } from '@loopfab/contracts'
import { Effect, Option, Schema } from 'effect'

import { buildFailure } from './failure.ts'
import type { BuildOutcome, CheckResult } from './model.ts'

const PROGRESS = 'progress.json'
const SESSION = 'session/'
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

const CheckSummary = Schema.Union([
    Schema.Struct({
        _tag: Schema.Literal('exited'),
        exitCode: Schema.Int,
        stdoutTruncated: Schema.Boolean,
        stderrTruncated: Schema.Boolean,
    }),
    Schema.Struct({ _tag: Schema.Literal('timed-out'), timeoutMs: Schema.Number }),
])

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
    outcome: Schema.NullOr(Ended),
})
const decodeProgress = Schema.decodeUnknownEffect(Schema.fromJsonString(Progress))

export interface RecordedRun {
    readonly id: string
    readonly status: RunStatus
    readonly revision: string
    readonly base: string
    readonly issue: string
    readonly checks: readonly CheckResult[]
    readonly pending: Option.Option<string>
    readonly outcome: Option.Option<BuildOutcome>
    readonly checkpoint: Option.Option<string>
    readonly session: Option.Option<AgentSession>
}

export interface RunProgress {
    readonly base: string
    readonly issue: string
    readonly checks: readonly CheckResult[]
    readonly pending: Option.Option<string>
    readonly checkpoint: Option.Option<string>
    readonly session: Option.Option<AgentSession>
}

export const issueDigest = (body: string) => createHash('sha256').update(body).digest('hex')

const checkFile = (index: number, stream: 'stdout' | 'stderr') => `checks/${index + 1}.${stream}`

const summarize = (check: CheckResult) =>
    check._tag === 'exited'
        ? {
              _tag: check._tag,
              exitCode: check.exitCode,
              stdoutTruncated: check.stdoutTruncated,
              stderrTruncated: check.stderrTruncated,
          }
        : { _tag: check._tag, timeoutMs: check.timeoutMs }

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

const corrupt = (id: string) => buildFailure('state', 'read-run', { detail: `run ${id} has an unreadable record` })

const readRecorded = Effect.fnUntraced(function* (
    id: string,
    status: RunStatus,
    revision: string,
    checkpoint: Option.Option<string>,
    files: ReadonlyMap<string, Uint8Array>,
) {
    const text = (path: string) => {
        const data = files.get(path)

        if (data === undefined) {
            return Effect.fail(corrupt(id))
        }

        return Effect.try({ try: () => decoder.decode(data), catch: () => corrupt(id) })
    }

    const progress = yield* text(PROGRESS).pipe(
        Effect.flatMap((json) => decodeProgress(json, { onExcessProperty: 'error' })),
        Effect.mapError(() => corrupt(id)),
    )
    const checks: CheckResult[] = []

    for (const [index, summary] of progress.checks.entries()) {
        const stdout = yield* text(checkFile(index, 'stdout'))
        const stderr = yield* text(checkFile(index, 'stderr'))
        checks.push({ ...summary, stdout, stderr })
    }

    const sessionFiles = new Map(
        files
            .entries()
            .filter(([path]) => path.startsWith(SESSION))
            .map(([path, data]) => [path.slice(SESSION.length), data] as const),
    )
    const last = checks.at(-1)
    let outcome = Option.none<BuildOutcome>()

    if (progress.outcome !== null) {
        const requiresCheck = ['check-failed', 'branch-conflict', 'published'].includes(progress.outcome._tag)

        if (requiresCheck && last === undefined) {
            return yield* corrupt(id)
        }

        outcome = Option.some({
            ...progress.outcome,
            ...(requiresCheck && { check: last }),
            id,
            base: progress.base,
            checks,
        } as BuildOutcome)
    }

    return {
        id,
        status,
        revision,
        base: progress.base,
        issue: progress.issue,
        checks,
        pending: Option.fromNullishOr(progress.pending),
        outcome,
        checkpoint,
        session: sessionFiles.size === 0 ? Option.none() : Option.some({ files: sessionFiles }),
    } satisfies RecordedRun
})

export const loadRun = Effect.fnUntraced(function* (id: string) {
    const state = yield* RunState
    const stored = yield* state
        .load(id)
        .pipe(
            Effect.mapError((error) => buildFailure('state', 'load-run', { detail: error.detail ?? error.operation })),
        )

    if (Option.isNone(stored)) {
        return Option.none<RecordedRun>()
    }

    const { status, revision, checkpoint, files } = stored.value

    return Option.some(yield* readRecorded(id, status, revision, checkpoint, files))
})

const runFiles = (progress: RunProgress, outcome: Option.Option<BuildOutcome>) => {
    const files = new Map<string, Uint8Array>()
    const json = {
        version: 1,
        base: progress.base,
        issue: progress.issue,
        checks: progress.checks.map((check) => summarize(check)),
        pending: Option.getOrNull(progress.pending),
        outcome: Option.getOrNull(Option.map(outcome, ending)),
    }
    files.set(PROGRESS, encoder.encode(`${JSON.stringify(json, undefined, 2)}\n`))

    for (const [index, check] of progress.checks.entries()) {
        files.set(checkFile(index, 'stdout'), encoder.encode(check.stdout))
        files.set(checkFile(index, 'stderr'), encoder.encode(check.stderr))
    }

    if (Option.isSome(progress.session)) {
        for (const [path, data] of progress.session.value.files) {
            files.set(`${SESSION}${path}`, data)
        }
    }

    return files
}

export const makeJournal = (id: string, revision: Option.Option<string>) => {
    let current = revision

    return Effect.fnUntraced(function* (
        status: RunStatus,
        progress: RunProgress,
        outcome: Option.Option<BuildOutcome> = Option.none(),
    ) {
        const state = yield* RunState
        const saved = yield* state
            .save(id, { status, checkpoint: progress.checkpoint, files: runFiles(progress, outcome) }, current)
            .pipe(
                Effect.mapError((error) =>
                    buildFailure('state', 'save-run', {
                        detail:
                            error._tag === 'run-conflict'
                                ? `another process advanced run ${id}`
                                : (error.detail ?? error.operation),
                    }),
                ),
            )
        current = Option.some(saved)
    })
}
