import type { TestCase, TokenResult } from './junit.ts'
import type { AcceptanceItem } from './plan.ts'

export const VERDICTS = ['pass', 'fail', 'inconclusive', 'missing', 'not-testable', 'blocked'] as const

export type Verdict = (typeof VERDICTS)[number]

export const VERDICT_REASONS = ['regression', 'passes-on-base', 'skipped', 'base-unusable', 'preserved'] as const

type VerdictReason = (typeof VERDICT_REASONS)[number]

export interface ItemVerdict {
    readonly id: string
    readonly verdict: Verdict
    readonly reason?: VerdictReason
    readonly message?: string
}

export interface Regression {
    readonly id: string
    readonly message?: string
}

export type RunResults =
    | { readonly _tag: 'blocked'; readonly detail: string }
    | { readonly _tag: 'ran'; readonly results: ReadonlyMap<string, TokenResult> }

export const VERIFY_OUTCOMES = ['passed', 'failed', 'inconclusive', 'blocked'] as const

export type VerifyVerdict = (typeof VERIFY_OUTCOMES)[number]

const MESSAGE_LIMIT = 500
const NAME_LIMIT = 200

const caseName = (testCase: TestCase) => {
    const name = testCase.name
        .replaceAll(/[\p{Cc}\s]+/gu, ' ')
        .trim()
        .slice(0, NAME_LIMIT)

    return name === '' ? 'unnamed test case' : name
}

const failed = (id: string, result: TokenResult, base: TokenResult | undefined): ItemVerdict => ({
    id,
    verdict: 'fail',
    ...(base?.state === 'pass' && { reason: 'regression' as const }),
    ...(result.message !== undefined && { message: result.message.slice(0, MESSAGE_LIMIT) }),
})

export interface Declarations {
    readonly notTestable: ReadonlyMap<string, string>
    readonly preserved: ReadonlyMap<string, string>
}

export const NO_DECLARATIONS: Declarations = { notTestable: new Map(), preserved: new Map() }

const passedOnHead = (item: AcceptanceItem, base: RunResults, preserved: string | undefined): ItemVerdict => {
    if (base._tag === 'blocked') {
        return { id: item.id, verdict: 'inconclusive', reason: 'base-unusable' }
    }

    const state = base.results.get(item.id)?.state

    if (state === 'skipped') {
        return { id: item.id, verdict: 'inconclusive', reason: 'base-unusable' }
    }

    if (state !== 'pass') {
        return { id: item.id, verdict: 'pass' }
    }

    if (preserved !== undefined) {
        return { id: item.id, verdict: 'pass', reason: 'preserved', message: preserved }
    }

    return { id: item.id, verdict: item.operation === 'added' ? 'inconclusive' : 'pass', reason: 'passes-on-base' }
}

export const judgeItem = (
    item: AcceptanceItem,
    base: RunResults,
    head: RunResults,
    declared: Declarations,
): ItemVerdict => {
    if (head._tag === 'blocked') {
        return { id: item.id, verdict: 'blocked' }
    }

    const result = head.results.get(item.id)
    const reason = declared.notTestable.get(item.id)

    if (result === undefined) {
        return reason === undefined
            ? { id: item.id, verdict: 'missing' }
            : { id: item.id, verdict: 'not-testable', message: reason }
    }

    if (result.state === 'skipped') {
        return { id: item.id, verdict: 'inconclusive', reason: 'skipped' }
    }

    if (result.state !== 'pass') {
        return failed(item.id, result, base._tag === 'ran' ? base.results.get(item.id) : undefined)
    }

    return passedOnHead(item, base, declared.preserved.get(item.id))
}

const VERDICTS_WITH_CASE = new Set<ItemVerdict['verdict']>(['pass', 'fail', 'inconclusive'])

const hadCase = (id: string, rounds: readonly { readonly items: readonly ItemVerdict[] }[]) => {
    const verdicts = rounds.flatMap((round) => round.items.filter((item) => item.id === id))
    const latest = verdicts.findLast((item) => item.verdict !== 'blocked')?.verdict

    return latest !== undefined && VERDICTS_WITH_CASE.has(latest)
}

export const failLostItems = (
    items: readonly ItemVerdict[],
    rounds: readonly { readonly items: readonly ItemVerdict[] }[],
    failures: readonly TestCase[],
): ItemVerdict[] => {
    const message = failures
        .map((testCase) => [caseName(testCase), testCase.message].filter((part) => part !== undefined).join(': '))
        .join('\n')
        .slice(0, MESSAGE_LIMIT)

    return items.map((item) =>
        item.verdict === 'missing' && hadCase(item.id, rounds)
            ? { id: item.id, verdict: 'fail', ...(message !== '' && { message }) }
            : item,
    )
}

export const regressionsOf = (
    items: readonly AcceptanceItem[],
    earlier: RunResults,
    failures: readonly TestCase[] = [],
): readonly Regression[] => {
    if (earlier._tag === 'blocked') {
        return []
    }

    const planned = new Set(items.map((item) => item.id))

    const found = new Map<string, string | undefined>()

    for (const [token, result] of earlier.results) {
        if (!planned.has(token) && (result.state === 'failure' || result.state === 'error')) {
            found.set(token, result.message)
        }
    }

    for (const failure of failures) {
        const name = caseName(failure)

        if (!found.has(name)) {
            found.set(name, failure.message)
        }
    }

    return [...found].map(([id, message]) => ({
        id,
        ...(message !== undefined && { message: message.slice(0, MESSAGE_LIMIT) }),
    }))
}

export const outcomeOf = (
    verdicts: readonly ItemVerdict[],
    regressions: readonly Regression[] = [],
    isEarlierBlocked = false,
    serious = 0,
): VerifyVerdict => {
    const hasVerdict = (verdict: Verdict) => verdicts.some((item) => item.verdict === verdict)

    if (hasVerdict('fail') || regressions.length > 0 || serious > 0) {
        return 'failed'
    }

    if (isEarlierBlocked || hasVerdict('blocked')) {
        return 'blocked'
    }

    return hasVerdict('missing') || hasVerdict('inconclusive') || (verdicts.length > 0 && !hasVerdict('pass'))
        ? 'inconclusive'
        : 'passed'
}

export const requiresRepair = (verdict: ItemVerdict) =>
    verdict.verdict === 'missing' || verdict.verdict === 'inconclusive'

export const orphansOf = (items: readonly AcceptanceItem[], head: RunResults): readonly string[] => {
    if (head._tag === 'blocked') {
        return []
    }

    const known = new Set(items.map((item) => item.id))

    return head.results
        .keys()
        .filter((token) => !known.has(token))
        .toArray()
}
