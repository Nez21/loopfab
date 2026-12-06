import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'

import { repositoryFixture } from './fixture.ts'

const MAIN = join(import.meta.dirname, '..', 'main.ts')

describe('loopfab status', () => {
    it('prints each line once without extra arguments', (context) => {
        const { repository } = repositoryFixture(context)

        expect(execFileSync('node', [MAIN, 'status'], { cwd: repository, encoding: 'utf8' })).toBe('no runs recorded\n')
    })
})
