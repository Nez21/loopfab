import { describe, expect, it } from '@effect/vitest'

import { DECLARATION, parseDeclaration, PRESERVED } from '../declaration.ts'
import type { AcceptanceItem } from '../plan.ts'

const item = (id: string): AcceptanceItem => ({
    id,
    capability: 'greeting',
    requirement: 'Greet',
    scenario: id,
    operation: 'added',
    text: '',
})

const ITEMS = [item('sc:0000abcd'), item('sc:0000beef')]

describe('parseDeclaration', () => {
    it('reads one reason per scenario and skips blank lines', () => {
        const parsed = parseDeclaration(
            '- [sc:0000abcd] needs a real model\n\n- [sc:0000beef]  needs a person \n',
            ITEMS,
        )

        expect(parsed).toStrictEqual({
            _tag: 'declared',
            reasons: new Map([
                ['sc:0000abcd', 'needs a real model'],
                ['sc:0000beef', 'needs a person'],
            ]),
        })
    })

    it.each([
        ['a line in another format', '* sc:0000abcd needs a model', 'line 1 is not'],
        ['an unknown token', '- [sc:ffffffff] needs a model', 'line 1 names sc:ffffffff, which is not a scenario'],
        ['a repeated token', '- [sc:0000abcd] one\n- [sc:0000abcd] two', 'line 2 names sc:0000abcd a second time'],
        ['an empty reason', '- [sc:0000abcd] ', 'line 1 needs a reason'],
        ['a long reason', `- [sc:0000abcd] ${'x'.repeat(501)}`, 'line 1 needs a reason'],
    ])('refuses %s', (_name, text, detail) => {
        const parsed = parseDeclaration(text, ITEMS)

        expect(parsed._tag).toBe('invalid')
        expect(parsed._tag === 'invalid' && parsed.detail).toContain(detail)
    })

    it('names the preserved file and refuses a token declared not testable', () => {
        const parsed = parseDeclaration('- [sc:0000abcd] keeps it', ITEMS, PRESERVED, new Map([['sc:0000abcd', 'x']]))

        expect(parsed).toStrictEqual({
            _tag: 'invalid',
            detail: `${PRESERVED} line 1 names sc:0000abcd, which is also declared in ${DECLARATION}`,
        })
    })
})
