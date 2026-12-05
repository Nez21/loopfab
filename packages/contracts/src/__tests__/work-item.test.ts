import { describe, expect, it } from '@effect/vitest'
import { Effect, Result, Schema } from 'effect'

import { decodeWorkItem, WorkItem, WorkItemDecodeError } from '../index.ts'

describe('decodeWorkItem', () => {
    it.effect.each(['\n', '\r\n'])('preserves the Markdown body after frontmatter with %j line endings', (eol) =>
        Effect.gen(function* () {
            const body = `${eol}# Fix the Widget${eol}  Keep this space.  ${eol}`
            const item = yield* decodeWorkItem('rename-later.md', `---${eol}id:  fix-widget  ${eol}---${eol}${body}`)
            expect(item).toEqual({ id: 'fix-widget', body })
        }),
    )

    it.effect('uses a filename slug without removing any Markdown when there is no frontmatter', () =>
        Effect.gen(function* () {
            const body = ' ---\n\n# Keep the whole document\n'
            const item = yield* decodeWorkItem('Fix__the_WIDGET!!.MD', body)
            expect(item).toEqual({ id: 'fix-the-widget', body })
        }),
    )

    it.effect('strips an empty frontmatter block and uses the filename', () =>
        Effect.gen(function* () {
            const item = yield* decodeWorkItem('fix-widget.md', '---\n \n---\nBody')
            expect(item).toEqual({ id: 'fix-widget', body: 'Body' })
        }),
    )

    const invalidDocuments = [
        { filename: 'fix-widget.md', markdown: '---\nid: ../other\n---\nBody', reason: 'invalid-id' },
        { filename: 'fix-widget.md', markdown: '---\nid:\n---\nBody', reason: 'invalid-id' },
        { filename: 'fix-widget.md', markdown: '---\nid: "other"\n---\nBody', reason: 'invalid-id' },
        { filename: 'fix-widget.md', markdown: '---\nid: fix--widget\n---\nBody', reason: 'invalid-id' },
        { filename: '!!!.md', markdown: 'Body', reason: 'invalid-id' },
        { filename: 'fix-widget.md', markdown: '---\nid: fix-widget\n--- ', reason: 'invalid-frontmatter' },
        { filename: 'fix-widget.md', markdown: '---\nid fix-widget\n---\nBody', reason: 'invalid-frontmatter' },
        { filename: 'fix-widget.md', markdown: '---\nname: other\n---\nBody', reason: 'invalid-frontmatter' },
        { filename: 'fix-widget.md', markdown: '---\nid: one\nid: two\n---\nBody', reason: 'invalid-frontmatter' },
        { filename: 'fix-widget.md', markdown: '---\n---\n\t \r\n', reason: 'empty-body' },
        { filename: 'fix-widget.md', markdown: '---\n---', reason: 'empty-body' },
    ]

    it.effect.each(invalidDocuments)('rejects $filename with $markdown as $reason', ({ filename, markdown, reason }) =>
        Effect.gen(function* () {
            const result = yield* Effect.result(decodeWorkItem(filename, markdown))
            expect.assert(Result.isFailure(result))
            expect(result.failure).toBeInstanceOf(WorkItemDecodeError)
            expect(result.failure.reason).toBe(reason)
        }),
    )
})

describe('WorkItem', () => {
    it('validates the ID and body and rejects excess properties by default', () => {
        const decode = Schema.decodeUnknownSync(WorkItem)
        expect(decode({ id: 'fix-widget-2', body: ' Body\n' })).toEqual({ id: 'fix-widget-2', body: ' Body\n' })
        expect(() => decode({ id: 'fix-widget-2', body: 'Body', extra: true })).toThrow()
        expect(() => decode({ id: 'FIX-WIDGET', body: 'Body' })).toThrow()
        expect(() => decode({ id: 'fix-widget-2', body: ' \n' })).toThrow()
    })
})
