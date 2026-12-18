import { locateQuote } from '@loopfab/attempt'
import { Effect, Option, Schema } from 'effect'

import { Text } from './finding.ts'
import type { Finding } from './finding.ts'

export const FILTER_FILE = '/tmp/loopfab-filter.json'

const ProposedDrop = Schema.Struct({
    index: Schema.Int,
    path: Text(4096),
    code: Text(8000),
    reason: Text(4000),
})
type ProposedDrop = typeof ProposedDrop.Type

export const FilterReport = Schema.Struct({
    dropped: Schema.Array(ProposedDrop).check(Schema.isMaxLength(200)),
})

const Dropped = Schema.Struct({
    index: Schema.Int,
    reason: Schema.String,
    path: Schema.String,
    startLine: Schema.Int,
    endLine: Schema.Int,
})

export const Filter = Schema.Struct({
    status: Schema.Literals(['complete', 'skipped']),
    dropped: Schema.Array(Dropped),
    rejected: Schema.Int,
})
export type Filter = typeof Filter.Type

export const SKIPPED_FILTER: Filter = { status: 'skipped', dropped: [], rejected: 0 }

export const isProtected = (finding: Finding) => finding.severity === 'critical' || finding.category === 'security'

export const acceptDrops = Effect.fnUntraced(function* <E, R>(
    findings: readonly Finding[],
    proposed: readonly ProposedDrop[],
    contentsOf: (path: string) => Effect.Effect<Option.Option<string>, E, R>,
) {
    const dropped: (typeof Dropped.Type)[] = []
    let rejected = 0

    for (const proposal of proposed) {
        const finding = findings[proposal.index]
        const isTaken = dropped.some((drop) => drop.index === proposal.index)

        if (finding === undefined || isTaken || isProtected(finding)) {
            rejected++
            continue
        }

        const contents = yield* contentsOf(proposal.path)
        const range = Option.flatMapNullishOr(contents, (text) => locateQuote(text, proposal.code))

        if (Option.isNone(range)) {
            rejected++
            continue
        }

        dropped.push({
            index: proposal.index,
            reason: proposal.reason,
            path: proposal.path,
            startLine: range.value.start,
            endLine: range.value.end,
        })
    }

    return { status: 'complete', dropped, rejected } satisfies Filter
})
