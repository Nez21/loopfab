import { describe, expect, it } from '@effect/vitest'

import { DECLARATION } from '../declaration.ts'
import { checkAdditions } from '../intake.ts'

const added = (path: string) => ({ status: 'A', mode: '100644', blob: 'b'.repeat(40), path })

describe('acceptance intake', () => {
    it('accepts new test files inside the acceptance paths', () => {
        expect(checkAdditions([added('tests/greet.test.js')], ['tests/**'])).toEqual({
            _tag: 'accepted',
            files: [{ path: 'tests/greet.test.js', mode: '100644', blob: 'b'.repeat(40) }],
        })
    })

    it.each([
        ['a changed file', { ...added('tests/old.test.js'), status: 'M' }, 'is not a new file'],
        ['a symlink', { ...added('tests/link.test.js'), mode: '120000' }, 'is not a regular file'],
        ['a file outside the paths', added('src/greet.test.js'), 'is outside the acceptance paths'],
        ['runner configuration', added('tests/conftest.py'), 'is runner configuration'],
        ['a path that reads as an option', added('--config=evil.test.js'), 'starts with "-"'],
        ['a path with a space', added('tests/greet by name.test.js'), 'has whitespace or shell characters'],
        ['a path with a quote', added("tests/it's.test.js"), 'has whitespace or shell characters'],
        ['a path with a glob', added('tests/*.test.js'), 'has whitespace or shell characters'],
    ])('rejects %s', (_name, entry, detail) => {
        const intake = checkAdditions([entry], ['tests/**', '*.test.js'])

        expect(intake).toMatchObject({ _tag: 'rejected', path: entry.path })
        expect(intake._tag === 'rejected' && intake.detail).toContain(detail)
    })

    it('rejects a candidate that adds nothing', () => {
        expect(checkAdditions([], ['tests/**'])).toMatchObject({ _tag: 'rejected', detail: 'no test files were added' })
    })

    it('accepts a declaration next to the test files', () => {
        expect(checkAdditions([added('tests/greet.test.js'), added(DECLARATION)], ['tests/**'])).toEqual({
            _tag: 'accepted',
            files: [{ path: 'tests/greet.test.js', mode: '100644', blob: 'b'.repeat(40) }],
            declarationBlob: 'b'.repeat(40),
        })
    })

    it('accepts a candidate that adds only a declaration', () => {
        expect(checkAdditions([added(DECLARATION)], ['tests/**'])).toEqual({
            _tag: 'accepted',
            files: [],
            declarationBlob: 'b'.repeat(40),
        })
    })

    it('rejects a changed declaration', () => {
        expect(checkAdditions([{ ...added(DECLARATION), status: 'M' }], ['tests/**'])).toMatchObject({
            _tag: 'rejected',
            path: DECLARATION,
        })
    })
})
