import { loadRecord, makeRecordSaver, recordReader, recordWriter } from '@loopfab/attempt'
import { AgentErrorReason } from '@loopfab/contracts'
import type { AgentSession, RunStatus } from '@loopfab/contracts'
import { Effect, Option, Schema } from 'effect'

import { Conformance } from './conformance.ts'
import { DISPUTE_RULINGS } from './dispute.ts'
import { CASE_STATES } from './junit.ts'
import type { VerifyOutcome } from './model.ts'
import type { AcceptanceItem } from './plan.ts'
import { VERDICT_REASONS, VERDICTS, VERIFY_OUTCOMES } from './verdict.ts'
import type { RunResults } from './verdict.ts'

const Declared = Schema.Struct({ id: Schema.String, reason: Schema.String })

const PROGRESS = 'progress.json'
const JUNIT_DIRECTORY = 'junit/'

const Item = Schema.Struct({
    id: Schema.String,
    capability: Schema.String,
    requirement: Schema.String,
    scenario: Schema.String,
    operation: Schema.Literals(['added', 'modified']),
    text: Schema.String,
})

const File = Schema.Struct({ path: Schema.String, mode: Schema.String, blob: Schema.String })

const ItemVerdict = Schema.Struct({
    id: Schema.String,
    verdict: Schema.Literals(VERDICTS),
    reason: Schema.optionalKey(Schema.Literals(VERDICT_REASONS)),
    message: Schema.optionalKey(Schema.String),
})

const Regression = Schema.Struct({ id: Schema.String, message: Schema.optionalKey(Schema.String) })

const Dispute = Schema.Struct({
    id: Schema.String,
    ruling: Schema.Literals(DISPUTE_RULINGS),
    reason: Schema.String,
    quote: Schema.optionalKey(Schema.String),
    claim: Schema.optionalKey(Schema.String),
})

const StoredResults = Schema.Union([
    Schema.Struct({ _tag: Schema.Literal('blocked'), detail: Schema.String }),
    Schema.Struct({
        _tag: Schema.Literal('ran'),
        results: Schema.Array(
            Schema.Struct({
                id: Schema.String,
                state: Schema.Literals(CASE_STATES),
                message: Schema.optionalKey(Schema.String),
            }),
        ),
    }),
])

const Published = Schema.Struct({ branch: Schema.String, commit: Schema.String })

const Round = Schema.Struct({
    head: Schema.String,
    outcome: Schema.Literals(VERIFY_OUTCOMES),
    items: Schema.Array(ItemVerdict),
    orphans: Schema.Array(Schema.String),
    regressions: Schema.optionalKey(Schema.Array(Regression)),
    retired: Schema.optionalKey(Schema.Array(Schema.String)),
    disputes: Schema.optionalKey(Schema.Array(Dispute)),
    conformance: Schema.optionalKey(Conformance),
    detail: Schema.optionalKey(Schema.String),
})

const Ended = Schema.Union([
    Schema.Struct({ _tag: Schema.Literals(['skipped', 'quota', 'branch-conflict']) }),
    Schema.Struct({ _tag: Schema.Literal('plan-failed'), detail: Schema.String }),
    Schema.Struct({
        _tag: Schema.Literal('agent-error'),
        reason: AgentErrorReason,
        exitCode: Schema.optionalKey(Schema.Int),
    }),
    Schema.Struct({ _tag: Schema.Literal('invalid-candidate'), path: Schema.optionalKey(Schema.String) }),
    Schema.Struct({ _tag: Schema.Literal('plan-disputed'), disputes: Schema.Array(Dispute) }),
    Schema.Struct({
        _tag: Schema.Literals(VERIFY_OUTCOMES),
        items: Schema.Array(ItemVerdict),
        orphans: Schema.Array(Schema.String),
        regressions: Schema.optionalKey(Schema.Array(Regression)),
        retired: Schema.optionalKey(Schema.Array(Schema.String)),
        disputes: Schema.optionalKey(Schema.Array(Dispute)),
        conformance: Schema.optionalKey(Conformance),
        tests: Schema.optionalKey(Published),
        detail: Schema.optionalKey(Schema.String),
    }),
])

const Progress = Schema.Struct({
    version: Schema.Literal(1),
    base: Schema.String,
    head: Schema.String,
    planDigest: Schema.String,
    plan: Schema.Array(Item),
    tests: Schema.optionalKey(
        Schema.Struct({
            candidate: Schema.String,
            files: Schema.Array(File),
            declared: Schema.optionalKey(Schema.Array(Declared)),
            preserved: Schema.optionalKey(Schema.Array(Declared)),
        }),
    ),
    retired: Schema.optionalKey(Schema.Array(File)),
    published: Schema.optionalKey(Schema.String),
    baseResults: Schema.optionalKey(StoredResults),
    repairs: Schema.Int,
    pending: Schema.optionalKey(Schema.String),
    rounds: Schema.Array(Round),
    outcome: Schema.optionalKey(Ended),
})

export type VerifyProgress = Omit<typeof Progress.Type, 'version' | 'baseResults' | 'plan'> & {
    readonly plan: readonly AcceptanceItem[]
    readonly baseResults?: RunResults
    readonly junit: ReadonlyMap<string, string>
    readonly checkpoint: Option.Option<string>
    readonly session: Option.Option<AgentSession>
}

export interface RecordedVerify {
    readonly status: RunStatus
    readonly revision: string
    readonly progress: VerifyProgress
}

export const candidateReference = (id: string, commit: string) => `refs/loopfab/candidates/verify/${id}/${commit}`

const storeResults = (results: RunResults): typeof StoredResults.Type =>
    results._tag === 'blocked'
        ? results
        : {
              _tag: 'ran',
              results: results.results
                  .entries()
                  .map(([id, result]) => ({ id, ...result }))
                  .toArray(),
          }

const loadResults = (stored: typeof StoredResults.Type): RunResults =>
    stored._tag === 'blocked'
        ? stored
        : {
              _tag: 'ran',
              results: new Map(stored.results.map(({ id, ...result }) => [id, result])),
          }

const ending = (outcome: VerifyOutcome): typeof Ended.Type => {
    const { id: _id, base: _base, head: _head, ...ended } = outcome

    return ended
}

export const restoreOutcome = (id: string, progress: VerifyProgress): Option.Option<VerifyOutcome> => {
    const recorded = progress.outcome

    return recorded === undefined
        ? Option.none()
        : Option.some({ ...recorded, id, base: progress.base, head: progress.head } as VerifyOutcome)
}

export const loadVerify = Effect.fnUntraced(function* (id: string) {
    const stored = yield* loadRecord(id)

    if (Option.isNone(stored)) {
        return Option.none<RecordedVerify>()
    }

    const { status, revision, checkpoint, files } = stored.value
    const reader = recordReader(id, files)
    const { version: _version, baseResults, ...progress } = yield* reader.json(PROGRESS, Progress)
    const junit = new Map<string, string>()

    const junitPaths = files.keys().filter((name) => name.startsWith(JUNIT_DIRECTORY))

    for (const path of junitPaths) {
        junit.set(path.slice(JUNIT_DIRECTORY.length), yield* reader.text(path))
    }

    return Option.some<RecordedVerify>({
        status,
        revision,
        progress: {
            ...progress,
            ...(baseResults !== undefined && { baseResults: loadResults(baseResults) }),
            junit,
            checkpoint,
            session: reader.session(),
        },
    })
})

export const makeVerifyJournal = (id: string, revision: Option.Option<string>) => {
    const save = makeRecordSaver(id, revision, 'verify')

    return (status: RunStatus, progress: VerifyProgress, outcome: Option.Option<VerifyOutcome> = Option.none()) => {
        const writer = recordWriter()
        const { junit, checkpoint, session, baseResults, ...rest } = progress
        writer.json(PROGRESS, {
            version: 1,
            ...rest,
            ...(baseResults !== undefined && { baseResults: storeResults(baseResults) }),
            ...Option.match(outcome, { onNone: () => ({}), onSome: (ended) => ({ outcome: ending(ended) }) }),
        })

        for (const [name, text] of junit) {
            writer.files.set(`${JUNIT_DIRECTORY}${name}`, new TextEncoder().encode(text))
        }

        writer.session(session)

        return save(status, checkpoint, writer.files)
    }
}
