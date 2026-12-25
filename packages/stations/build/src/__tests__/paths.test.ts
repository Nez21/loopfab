import { describe, expect, it } from 'vitest'

import { isPathMatch } from '../index.ts'

describe('isPathMatch', () => {
    it.each([
        ['src/a.ts', 'src/*.ts', true],
        ['src/deep/a.ts', 'src/*.ts', false],
        ['src/.env', 'src/**', false],
        ['db/.keep', 'db/', true],
        ['db/a/b.sql', 'db/', true],
        ['db', 'db/', true],
        ['db-notes.md', 'db/', false],
    ])('%s against %s is %s', (path, glob, isMatch) => {
        expect(isPathMatch(path, glob)).toBe(isMatch)
    })
})
