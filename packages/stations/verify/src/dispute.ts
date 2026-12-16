import type { AcceptanceItem } from './plan.ts'
import type { ItemVerdict } from './verdict.ts'

export const RULINGS = '.loopfab-verify/rulings.md'

export const DISPUTE_RULINGS = ['test-wrong', 'code-wrong', 'spec-ambiguous', 'rejected'] as const

type DisputeRuling = (typeof DISPUTE_RULINGS)[number]

export interface DisputeRecord {
    readonly id: string
    readonly ruling: DisputeRuling
    readonly reason: string
    readonly quote?: string
    readonly claim?: string
}

export interface Dispute {
    readonly id: string
    readonly quote: string
    readonly reason: string
}

const DISPUTE_LINE = /^- \[(sc:[\da-f]{8})\] "([^"]*)"(?: (.*))?$/u
const RULING_LINE = /^- \[(sc:[\da-f]{8})\] (test-wrong|code-wrong|spec-ambiguous): (.+)$/u
const MAX_REASON = 500

const collapse = (text: string) => text.replaceAll(/\s+/gu, ' ').trim()

const problemOf = (
    match: RegExpExecArray,
    items: ReadonlyMap<string, AcceptanceItem>,
    failed: ReadonlySet<string>,
    seen: ReadonlySet<string>,
) => {
    const [, id = '', quote = '', reason = ''] = match
    const item = items.get(id)

    if (item === undefined) {
        return `${id} names no scenario of the plan`
    }

    if (seen.has(id)) {
        return `${id} is disputed more than once`
    }

    if (!failed.has(id)) {
        return `${id} did not fail in the previous round`
    }

    if (collapse(quote) === '' || !collapse(item.text).includes(collapse(quote))) {
        return `the quote "${quote}" is not in the scenario`
    }

    if (reason.trim().length === 0 || reason.length > MAX_REASON) {
        return `the reason must have 1 to ${MAX_REASON} characters`
    }

    return
}

export const checkDisputes = (text: string, items: readonly AcceptanceItem[], previous: readonly ItemVerdict[]) => {
    const byId = new Map(items.map((item) => [item.id, item]))
    const failed = new Set(previous.filter((verdict) => verdict.verdict === 'fail').map((verdict) => verdict.id))
    const seen = new Set<string>()
    const valid: Dispute[] = []
    const rejected: DisputeRecord[] = []

    for (const [index, raw] of text.split('\n').entries()) {
        const line = raw.trim()

        if (line === '') {
            continue
        }

        const match = DISPUTE_LINE.exec(line)

        if (match === null) {
            rejected.push({
                id: `line ${index + 1}`,
                ruling: 'rejected',
                reason: 'the line is not `- [sc:0123abcd] "quote from the scenario" reason`',
            })
            continue
        }

        const [, id = '', quote = '', reason = ''] = match
        const problem = problemOf(match, byId, failed, seen)
        seen.add(id)

        if (problem === undefined) {
            valid.push({ id, quote, reason: reason.trim() })
        } else {
            rejected.push({ id, ruling: 'rejected', reason: problem })
        }
    }

    return { valid, rejected }
}

const isRuling = (value: string | undefined): value is DisputeRuling =>
    DISPUTE_RULINGS.some((ruling) => ruling === value)

export const readRulings = (text: string, disputes: readonly Dispute[]): readonly DisputeRecord[] => {
    const rulings = new Map<string, DisputeRecord>()

    for (const line of text.split('\n')) {
        const match = RULING_LINE.exec(line.trim())
        const [, id = '', ruling, reason = ''] = match ?? []

        if (match !== null && !rulings.has(id) && isRuling(ruling)) {
            rulings.set(id, { id, ruling, reason: reason.trim() })
        }
    }

    return disputes.map((dispute) => ({
        ...(rulings.get(dispute.id) ?? { id: dispute.id, ruling: 'code-wrong', reason: 'no ruling was given' }),
        quote: dispute.quote,
        claim: dispute.reason,
    }))
}
