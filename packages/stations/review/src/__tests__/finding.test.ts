import { describe, expect, it } from '@effect/vitest'
import { Schema } from 'effect'

import { Report, checkCitation, isOutOfScope } from '../finding.ts'
import type { ReportedFinding } from '../finding.ts'
import { Round } from '../journal.ts'

const reported: ReportedFinding = {
    path: 'src/app.ts',
    code: 'one',
    severity: 'low',
    category: 'style',
    confidence: 'low',
    message: 'short names',
}

const RULES = [{ id: 'names', text: 'Names are short.\nErrors carry context.' }]

describe('findings', () => {
    it('requires a confidence in new reports', () => {
        const { confidence: _confidence, ...withoutConfidence } = reported

        expect(Schema.is(Report)({ findings: [reported] })).toBe(true)
        expect(Schema.is(Report)({ findings: [withoutConfidence] })).toBe(false)
    })

    it('loads recorded rounds whose findings have no confidence or scope count', () => {
        const { confidence: _confidence, ...withoutConfidence } = reported

        expect(
            Schema.is(Round)({
                status: 'complete',
                findings: [{ ...withoutConfidence, startLine: 1, endLine: 1 }],
                unanchored: 0,
            }),
        ).toBe(true)
    })

    it('keeps a citation only when the rule and its quoted lines exist', () => {
        const cited = { ...reported, rule: { id: 'names', quote: 'Names are short.\n  Errors carry context.' } }

        expect(checkCitation(cited, RULES)).toEqual(cited)
        expect(checkCitation({ ...cited, rule: { id: 'other', quote: 'Names are short.' } }, RULES)).toEqual(reported)
        expect(checkCitation({ ...cited, rule: { id: 'names', quote: 'Names are long.' } }, RULES)).toEqual(reported)
    })

    it('treats uncited style and documentation findings as out of scope', () => {
        expect(isOutOfScope(reported)).toBe(true)
        expect(isOutOfScope({ ...reported, category: 'documentation' })).toBe(true)
        expect(isOutOfScope({ ...reported, rule: { id: 'names', quote: 'Names are short.' } })).toBe(false)
        expect(isOutOfScope({ ...reported, category: 'bug' })).toBe(false)
    })
})
