import { createHash } from 'node:crypto'

import { RunNamespace, RunState, reportSaved } from '@loopfab/contracts'
import type { AgentSession, RunStatus } from '@loopfab/contracts'
import { Effect, Option, Schema } from 'effect'

import { stageFailure } from './failure.ts'
import type { StageFailure } from './failure.ts'
import { InterviewRound, Questions, emptyInterview } from './interview.ts'
import type { Interview } from './interview.ts'
import type { CheckResult } from './model.ts'

const SESSION = 'session/'
const INTERVIEW = 'interview.json'

const InterviewRecord = Schema.Struct({
    version: Schema.Literal(1),
    pending: Schema.NullOr(Questions),
    rounds: Schema.Array(InterviewRound),
})
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

export const CheckSummary = Schema.Union([
    Schema.Struct({
        _tag: Schema.Literal('exited'),
        exitCode: Schema.Int,
        stdoutTruncated: Schema.Boolean,
        stderrTruncated: Schema.Boolean,
    }),
    Schema.Struct({ _tag: Schema.Literal('timed-out'), timeoutMs: Schema.Number }),
])
export type CheckSummary = typeof CheckSummary.Type

export const issueDigest = (body: string) => createHash('sha256').update(body).digest('hex')

export const summarizeCheck = (check: CheckResult): CheckSummary =>
    check._tag === 'exited'
        ? {
              _tag: check._tag,
              exitCode: check.exitCode,
              stdoutTruncated: check.stdoutTruncated,
              stderrTruncated: check.stderrTruncated,
          }
        : { _tag: check._tag, timeoutMs: check.timeoutMs }

const checkFile = (index: number, stream: 'stdout' | 'stderr') => `checks/${index + 1}.${stream}`

export const corruptRecord = (id: string) =>
    stageFailure('state', 'read-run', { detail: `run ${id} has an unreadable record` })

export const recordReader = (id: string, files: ReadonlyMap<string, Uint8Array>) => {
    const text = (path: string) => {
        const data = files.get(path)

        if (data === undefined) {
            return Effect.fail(corruptRecord(id))
        }

        return Effect.try({ try: () => decoder.decode(data), catch: () => corruptRecord(id) })
    }

    const json = <Value extends Schema.Top & { readonly DecodingServices: never }>(path: string, schema: Value) =>
        text(path).pipe(
            Effect.flatMap((content) =>
                Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(content, { onExcessProperty: 'error' }),
            ),
            Effect.mapError(() => corruptRecord(id)),
        )

    const checks = Effect.fnUntraced(function* (summaries: readonly CheckSummary[]) {
        const results: CheckResult[] = []

        for (const [index, summary] of summaries.entries()) {
            const stdout = yield* text(checkFile(index, 'stdout'))
            const stderr = yield* text(checkFile(index, 'stderr'))
            results.push({ ...summary, stdout, stderr })
        }

        return results
    })

    const session = (): Option.Option<AgentSession> => {
        const sessionFiles = new Map(
            files
                .entries()
                .filter(([path]) => path.startsWith(SESSION))
                .map(([path, data]) => [path.slice(SESSION.length), data] as const),
        )

        return sessionFiles.size === 0 ? Option.none() : Option.some({ files: sessionFiles })
    }

    const interview = (): Effect.Effect<Interview, StageFailure> =>
        files.has(INTERVIEW)
            ? json(INTERVIEW, InterviewRecord).pipe(
                  Effect.map((record) => ({ rounds: record.rounds, pending: Option.fromNullishOr(record.pending) })),
              )
            : Effect.succeed(emptyInterview)

    return { text, json, checks, session, interview }
}

export const recordWriter = () => {
    const files = new Map<string, Uint8Array>()

    return {
        files,
        json: (path: string, value: unknown) => {
            files.set(path, encoder.encode(`${JSON.stringify(value, undefined, 2)}\n`))
        },
        checks: (checks: readonly CheckResult[]) => {
            for (const [index, check] of checks.entries()) {
                files.set(checkFile(index, 'stdout'), encoder.encode(check.stdout))
                files.set(checkFile(index, 'stderr'), encoder.encode(check.stderr))
            }
        },
        interview: (interview: Interview) => {
            files.set(
                INTERVIEW,
                encoder.encode(
                    `${JSON.stringify({ version: 1, pending: Option.getOrNull(interview.pending), rounds: interview.rounds }, undefined, 2)}\n`,
                ),
            )
        },
        session: (session: Option.Option<AgentSession>) => {
            if (Option.isSome(session)) {
                for (const [path, data] of session.value.files) {
                    files.set(`${SESSION}${path}`, data)
                }
            }
        },
    }
}

export const loadRecord = (id: string) =>
    Effect.gen(function* () {
        const state = yield* RunState

        return yield* state
            .load(id)
            .pipe(
                Effect.mapError((error) =>
                    stageFailure('state', 'load-run', { detail: error.detail ?? error.operation }),
                ),
            )
    })

export const makeRecordSaver = (id: string, revision: Option.Option<string>, stage: string) => {
    let current = revision

    return Effect.fnUntraced(function* (
        status: RunStatus,
        checkpoint: Option.Option<string>,
        files: ReadonlyMap<string, Uint8Array>,
    ) {
        const state = yield* RunState
        const saved = yield* state.save(id, { status, checkpoint, files }, current).pipe(
            Effect.mapError((error) =>
                stageFailure('state', 'save-run', {
                    detail:
                        error._tag === 'run-conflict'
                            ? `another process advanced run ${id}`
                            : (error.detail ?? error.operation),
                }),
            ),
        )
        current = Option.some(saved)
        yield* reportSaved(
            Option.getOrElse(yield* RunNamespace, () => stage),
            id,
            saved,
            status,
            checkpoint,
        )
    })
}
