import { describe, expect, it } from 'vitest'

import { hasFailingCase, readJunit, resultsByToken, tokenOf } from '../junit.ts'

const VITEST = `<?xml version="1.0" encoding="UTF-8" ?>
<testsuites name="vitest tests" tests="4" failures="1" errors="0">
    <testsuite name="test/cart.test.ts" tests="4">
        <testcase classname="test/cart.test.ts" name="cart [sc:00000001] &gt; adds an item [sc:0000abcd]" time="0.002">
        </testcase>
        <testcase classname="test/cart.test.ts" name="cart &gt; totals [sc:0000beef]" time="0.001">
            <failure message="expected 3 to be 4 // Object.is equality" type="AssertionError">
<![CDATA[AssertionError: expected 3 to be 4 <with> brackets]]>
            </failure>
        </testcase>
        <testcase classname="test/cart.test.ts" name="cart &gt; later [sc:0000cafe]" time="0">
            <skipped/>
        </testcase>
        <!-- a comment with <tags> -->
        <testcase classname="test/cart.test.ts" name="no token here" time="0"/>
    </testsuite>
</testsuites>`

const NODE_TODO = `<?xml version="1.0" encoding="utf-8"?>
<testsuites>
    <testsuite name="coupons">
        <testcase name="applies [sc:0000aaaa]" time="0.1" classname="test">
            <skipped type="todo" message="todo"/>
            <failure type="testCodeFailure" message="boom &amp; more"/>
        </testcase>
    </testsuite>
</testsuites>`

const PYTEST = `<?xml version="1.0" encoding="utf-8"?><testsuites><testsuite name="pytest" errors="1"><testcase classname="test_x" name="test_setup_sc [sc:0000dddd]"><error message="failed on setup with &quot;fixture&quot;">trace</error></testcase></testsuite></testsuites>`

const LOAD_FAILURE = `<testsuites><testsuite name="test/coupon.test.ts"><testcase name="test/coupon.test.ts" classname="test/coupon.test.ts"><failure message="Failed to load url ../src/coupon.ts"/></testcase></testsuite></testsuites>`

describe('readJunit', () => {
    it('keeps character references outside Unicode instead of failing', () => {
        const xml = '<testsuite><testcase name="odd &#99999999; &#x41; &#66; [sc:0000abcd]"/></testsuite>'

        expect(readJunit(xml)?.map((testCase) => testCase.name)).toEqual(['odd &#99999999; A B [sc:0000abcd]'])
    })

    it('reads Vitest cases with decoded names, states and messages', () => {
        expect(readJunit(VITEST)).toStrictEqual([
            { name: 'cart [sc:00000001] > adds an item [sc:0000abcd]', state: 'pass' },
            {
                name: 'cart > totals [sc:0000beef]',
                state: 'failure',
                message: 'expected 3 to be 4 // Object.is equality',
            },
            { name: 'cart > later [sc:0000cafe]', state: 'skipped' },
            { name: 'no token here', state: 'pass' },
        ])
    })

    it('ranks error over failure over skipped', () => {
        expect(readJunit(NODE_TODO)).toStrictEqual([
            { name: 'applies [sc:0000aaaa]', state: 'failure', message: 'boom & more' },
        ])
        expect(readJunit(PYTEST)).toStrictEqual([
            { name: 'test_setup_sc [sc:0000dddd]', state: 'error', message: 'failed on setup with "fixture"' },
        ])
    })

    it('reads a single testsuite root and attribute values holding angle brackets', () => {
        expect(readJunit(`<testsuite><testcase name="a &lt;b> [sc:0000000f]"/></testsuite>`)).toStrictEqual([
            { name: 'a <b> [sc:0000000f]', state: 'pass' },
        ])
    })

    it.each([
        ['empty text', ''],
        ['no root suite', '<results><testcase name="x"/></results>'],
        ['unclosed element', '<testsuites><testsuite>'],
        ['mismatched close', '<testsuites><testsuite></testcase></testsuites>'],
        ['truncated comment', '<testsuites><!-- </testsuites>'],
    ])('returns nothing for %s', (_, xml) => {
        expect(readJunit(xml)).toBeUndefined()
    })
})

describe('tokenOf', () => {
    it('takes the last token in the name', () => {
        expect(tokenOf('cart [sc:00000001] > adds [sc:0000abcd]')).toBe('sc:0000abcd')
    })

    it('ignores tokens that are not eight lowercase hex digits', () => {
        expect(tokenOf('x [sc:ABCD1234] [sc:123]')).toBeUndefined()
    })
})

describe('resultsByToken', () => {
    it('keeps the worst state per token and ignores cases without one', () => {
        const results = resultsByToken([
            { name: 'a [sc:0000abcd]', state: 'pass' },
            { name: 'b [sc:0000abcd]', state: 'failure', message: 'no' },
            { name: 'c [sc:0000abcd]', state: 'skipped' },
            { name: 'plain', state: 'error' },
        ])

        expect([...results]).toStrictEqual([['sc:0000abcd', { state: 'failure', message: 'no' }]])
    })
})

describe('hasFailingCase', () => {
    it('sees a file that failed to load as a failing case', () => {
        const cases = readJunit(LOAD_FAILURE) ?? []

        expect(hasFailingCase(cases)).toBe(true)
        expect(resultsByToken(cases).size).toBe(0)
    })
})
