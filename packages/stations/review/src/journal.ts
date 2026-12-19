import { loadRecord, makeRecordSaver, recordReader, recordWriter } from '@loopfab/attempt'
import { Effect, Option, Schema } from 'effect'

import { Aggregation } from './aggregation.ts'
import { EffortTier } from './effort.ts'
import { Filter } from './filter.ts'
import { Finding, SEVERITIES } from './finding.ts'
import { Judge } from './judge.ts'
import { isLedTier } from './lead.ts'
import { LENSES } from './model.ts'

const PROGRESS = 'progress.json'

export const Round = Schema.Struct({
    status: Schema.Literals(['complete', 'incomplete']),
    reason: Schema.optionalKey(Schema.Literals(['report', 'agent'])),
    findings: Schema.Array(Finding),
    unanchored: Schema.Int,
    outOfScope: Schema.optionalKey(Schema.Int),
})
export type Round = typeof Round.Type

export const GroupProgress = Schema.Struct({
    files: Schema.Array(Schema.String),
    rules: Schema.Array(Schema.String),
    rounds: Schema.Array(Round),
    done: Schema.Boolean,
    filter: Schema.optionalKey(Filter),
    brief: Schema.optionalKey(Schema.String),
    lens: Schema.optionalKey(Schema.Literals(LENSES)),
})
export type GroupProgress = typeof GroupProgress.Type

export const Grouping = Schema.Literals(['none', 'fixed', 'model', 'lead', 'fallback'])
export type Grouping = typeof Grouping.Type

export const Progress = Schema.Struct({
    version: Schema.Literal(1),
    base: Schema.String,
    head: Schema.String,
    effort: Schema.optionalKey(EffortTier),
    grouping: Schema.optionalKey(Grouping),
    groups: Schema.Array(GroupProgress),
    conformance: Schema.optionalKey(Schema.Unknown),
    aggregation: Schema.optionalKey(Aggregation),
    judge: Schema.optionalKey(Judge),
    fixSeverity: Schema.optionalKey(Schema.Literals(SEVERITIES)),
})
export type Progress = typeof Progress.Type

export interface RecordedReview {
    readonly status: 'running' | 'paused' | 'finished'
    readonly progress: Progress
}

export const loadReview = Effect.fnUntraced(function* (id: string) {
    const stored = yield* loadRecord(id)

    if (Option.isNone(stored)) {
        return Option.none<RecordedReview & { readonly revision: string }>()
    }

    const progress = yield* recordReader(id, stored.value.files).json(PROGRESS, Progress)

    return Option.some({ status: stored.value.status, revision: stored.value.revision, progress })
})

export const makeReviewJournal = (id: string, revision: Option.Option<string>) => {
    const save = makeRecordSaver(id, revision, 'review')

    return (status: RecordedReview['status'], progress: Progress) => {
        const writer = recordWriter()
        writer.json(PROGRESS, progress)

        return save(status, Option.none(), writer.files)
    }
}

export const groupFindings = (group: GroupProgress) => group.rounds.flatMap((round) => round.findings)

export const isGroupFinished = (group: GroupProgress, tier: EffortTier) =>
    group.done && (isLedTier(tier) || group.filter !== undefined || groupFindings(group).length === 0)
