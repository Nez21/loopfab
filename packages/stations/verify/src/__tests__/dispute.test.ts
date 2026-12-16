import { describe, expect, it } from '@effect/vitest'

import { checkDisputes, readRulings } from '../dispute.ts'
import type { AcceptanceItem } from '../plan.ts'
import type { ItemVerdict } from '../verdict.ts'

const item = (id: string): AcceptanceItem => ({
    id,
    capability: 'greeting',
    requirement: 'Greet',
    scenario: id,
    operation: 'added',
    text: '- WHEN greet runs with Ada\n- THEN it prints   hello Ada',
})

const FAILED = 'sc:0000abcd'
const PASSED = 'sc:0000beef'
const ITEMS = [item(FAILED), item(PASSED)]
const PREVIOUS: readonly ItemVerdict[] = [
    { ...item(FAILED), verdict: 'fail', message: 'printed nothing' },
    { ...item(PASSED), verdict: 'pass' },
]

describe('checkDisputes', () => {
    it('accepts a quote from the scenario with whitespace collapsed', () => {
        const checked = checkDisputes(`\n- [${FAILED}] "THEN it prints hello Ada"  it reads stderr \n`, ITEMS, PREVIOUS)

        expect(checked).toStrictEqual({
            valid: [{ id: FAILED, quote: 'THEN it prints hello Ada', reason: 'it reads stderr' }],
            rejected: [],
        })
    })

    it.each([
        ['an unknown scenario', `- [sc:ffffffff] "THEN" why`, 'sc:ffffffff names no scenario of the plan'],
        ['a scenario that passed', `- [${PASSED}] "THEN" why`, `${PASSED} did not fail in the previous round`],
        ['a quote not in the scenario', `- [${FAILED}] "it sings" why`, 'the quote "it sings" is not in the scenario'],
        ['an empty quote', `- [${FAILED}] "" why`, 'the quote "" is not in the scenario'],
        ['a missing reason', `- [${FAILED}] "THEN"`, 'the reason must have 1 to 500 characters'],
        [
            'a reason that is too long',
            `- [${FAILED}] "THEN" ${'x'.repeat(501)}`,
            'the reason must have 1 to 500 characters',
        ],
    ])('rejects %s', (_name, text, reason) => {
        expect(checkDisputes(text, ITEMS, PREVIOUS).rejected).toStrictEqual([
            { id: reason.startsWith('sc:') ? reason.slice(0, 11) : FAILED, ruling: 'rejected', reason },
        ])
    })

    it('rejects a second dispute of the same scenario and a line in another form', () => {
        const checked = checkDisputes(
            `- [${FAILED}] "THEN" why\n- [${FAILED}] "WHEN" again\nplease look`,
            ITEMS,
            PREVIOUS,
        )

        expect(checked.valid.map((dispute) => dispute.id)).toStrictEqual([FAILED])
        expect(checked.rejected).toStrictEqual([
            { id: FAILED, ruling: 'rejected', reason: `${FAILED} is disputed more than once` },
            {
                id: 'line 3',
                ruling: 'rejected',
                reason: 'the line is not `- [sc:0123abcd] "quote from the scenario" reason`',
            },
        ])
    })
})

describe('readRulings', () => {
    const disputes = [
        { id: FAILED, quote: 'THEN', reason: 'why' },
        { id: PASSED, quote: 'THEN', reason: 'why' },
    ]

    it('takes the first ruling for each dispute and defaults to code-wrong', () => {
        const rulings = readRulings(
            `- [${FAILED}] test-wrong: it reads stderr\n- [${FAILED}] code-wrong: changed my mind\n- [${PASSED}] maybe: unsure\n`,
            disputes,
        )

        expect(rulings).toStrictEqual([
            { id: FAILED, ruling: 'test-wrong', reason: 'it reads stderr', quote: 'THEN', claim: 'why' },
            { id: PASSED, ruling: 'code-wrong', reason: 'no ruling was given', quote: 'THEN', claim: 'why' },
        ])
    })
})
