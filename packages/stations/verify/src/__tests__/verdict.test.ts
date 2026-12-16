import { describe, expect, it } from 'vitest'

import type { TokenResult } from '../junit.ts'
import type { AcceptanceItem } from '../plan.ts'
import { judgeItem, orphansOf, outcomeOf, regressionsOf, type ItemVerdict, type RunResults } from '../verdict.ts'

const NONE: ReadonlyMap<string, string> = new Map()
const DECLARED: ReadonlyMap<string, string> = new Map([['sc:0000abcd', 'needs a real model']])

const item = (operation: AcceptanceItem['operation'] = 'added'): AcceptanceItem => ({
    id: 'sc:0000abcd',
    capability: 'cart',
    requirement: 'Totals',
    scenario: 'Two items',
    operation,
    text: '- **WHEN** two items\n- **THEN** the total is their sum',
})

const ran = (result?: TokenResult): RunResults => ({
    _tag: 'ran',
    results: new Map(result === undefined ? [] : [['sc:0000abcd', result]]),
})

const blocked: RunResults = { _tag: 'blocked', detail: 'no JUnit file' }
const pass = { state: 'pass' } as const
const failure = { state: 'failure', message: 'expected 3 to be 4' } as const

describe('judgeItem', () => {
    it.each([
        { name: 'head blocked', base: ran(pass), head: blocked, expected: { verdict: 'blocked' } },
        { name: 'no head case', base: ran(failure), head: ran(), expected: { verdict: 'missing' } },
        {
            name: 'skipped on head',
            base: ran(failure),
            head: ran({ state: 'skipped' }),
            expected: { verdict: 'inconclusive', reason: 'skipped' },
        },
        {
            name: 'fails on both',
            base: ran(failure),
            head: ran(failure),
            expected: { verdict: 'fail', message: 'expected 3 to be 4' },
        },
        {
            name: 'passes on base, fails on head',
            base: ran(pass),
            head: ran(failure),
            expected: { verdict: 'fail', reason: 'regression', message: 'expected 3 to be 4' },
        },
        { name: 'error on head', base: blocked, head: ran({ state: 'error' }), expected: { verdict: 'fail' } },
        { name: 'fails on base, passes on head', base: ran(failure), head: ran(pass), expected: { verdict: 'pass' } },
        { name: 'no base case, passes on head', base: ran(), head: ran(pass), expected: { verdict: 'pass' } },
        {
            name: 'passes on both',
            base: ran(pass),
            head: ran(pass),
            expected: { verdict: 'inconclusive', reason: 'passes-on-base' },
        },
        {
            name: 'base blocked',
            base: blocked,
            head: ran(pass),
            expected: { verdict: 'inconclusive', reason: 'base-unusable' },
        },
        {
            name: 'skipped on base',
            base: ran({ state: 'skipped' }),
            head: ran(pass),
            expected: { verdict: 'inconclusive', reason: 'base-unusable' },
        },
    ])('$name', ({ base, head, expected }) => {
        expect(judgeItem(item(), base, head, NONE)).toStrictEqual({ id: 'sc:0000abcd', ...expected })
    })

    it('passes a modified scenario that already passed on base', () => {
        expect(judgeItem(item('modified'), ran(pass), ran(pass), NONE)).toStrictEqual({
            id: 'sc:0000abcd',
            verdict: 'pass',
            reason: 'passes-on-base',
        })
    })

    it('cuts a failure message to 500 characters', () => {
        const verdict = judgeItem(item(), ran(), ran({ state: 'failure', message: 'x'.repeat(600) }), NONE)

        expect(verdict.message).toHaveLength(500)
    })

    it('marks a declared scenario without a test as not testable', () => {
        expect(judgeItem(item(), ran(), ran(), DECLARED)).toStrictEqual({
            id: 'sc:0000abcd',
            verdict: 'not-testable',
            message: 'needs a real model',
        })
    })

    it('judges the test case of a declared scenario', () => {
        expect(judgeItem(item(), ran({ state: 'failure' }), ran(pass), DECLARED)).toStrictEqual({
            id: 'sc:0000abcd',
            verdict: 'pass',
        })
    })
})

const verdicts = (...values: ItemVerdict['verdict'][]) =>
    values.map((verdict, index) => ({ id: `sc:0000000${index}`, verdict }))

describe('outcomeOf', () => {
    it.each([
        [verdicts('pass', 'blocked', 'fail'), 'failed'],
        [verdicts('pass', 'blocked', 'missing'), 'blocked'],
        [verdicts('pass', 'missing'), 'inconclusive'],
        [verdicts('pass', 'not-testable'), 'passed'],
        [verdicts('not-testable'), 'inconclusive'],
        [verdicts('pass', 'inconclusive'), 'inconclusive'],
        [verdicts(), 'inconclusive'],
        [verdicts('pass', 'pass'), 'passed'],
    ] as const)('%j is %s', (items, expected) => {
        expect(outcomeOf(items)).toBe(expected)
    })

    it('fails a passing plan with a regression', () => {
        expect(outcomeOf(verdicts('pass'), [{ id: 'sc:eeeeeeee' }])).toBe('failed')
    })

    it('blocks a passing plan when the earlier tests are unusable', () => {
        expect(outcomeOf(verdicts('pass'), [], true)).toBe('blocked')
    })
})

describe('regressionsOf', () => {
    const earlier: RunResults = {
        _tag: 'ran',
        results: new Map<string, TokenResult>([
            ['sc:0000abcd', failure],
            ['sc:eeeeeeee', failure],
            ['sc:ffffffff', pass],
            ['sc:dddddddd', { state: 'error' }],
        ]),
    }

    it('lists failed and errored tokens outside the plan', () => {
        expect(regressionsOf([item()], earlier)).toStrictEqual([
            { id: 'sc:eeeeeeee', message: 'expected 3 to be 4' },
            { id: 'sc:dddddddd' },
        ])
    })

    it('finds none in a blocked run', () => {
        expect(regressionsOf([item()], blocked)).toStrictEqual([])
    })
})

describe('orphansOf', () => {
    it('lists head tokens that match no item', () => {
        const head: RunResults = {
            _tag: 'ran',
            results: new Map<string, TokenResult>([
                ['sc:0000abcd', pass],
                ['sc:ffffffff', pass],
            ]),
        }

        expect(orphansOf([item()], head)).toStrictEqual(['sc:ffffffff'])
        expect(orphansOf([item()], blocked)).toStrictEqual([])
    })
})
