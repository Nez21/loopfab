import { StageFailure } from '@loopfab/build'
import { describe, expect, it } from 'vitest'

import type { RunResult } from '../summary.ts'
import { candidateLines, exitCode, summary } from '../summary.ts'

const context = { id: 'fix-widget', base: 'b'.repeat(40), checks: [], candidates: [] }
const exited = {
    _tag: 'exited',
    exitCode: 1,
    stdout: '',
    stderr: '',
    stdoutTruncated: false,
    stderrTruncated: false,
} as const

const cases: readonly (readonly [RunResult, number, string])[] = [
    [
        {
            _tag: 'finished',
            outcome: {
                ...context,
                _tag: 'published',
                dependencyFiles: [],
                branch: 'loopfab/build/fix-widget',
                commit: 'c1',
                check: { ...exited, exitCode: 0 },
                checks: [{ ...exited, exitCode: 0 }],
                candidates: [],
            },
        },
        0,
        'published loopfab/build/fix-widget at c1',
    ],
    [
        {
            _tag: 'finished',
            outcome: {
                ...context,
                _tag: 'check-failed',
                check: exited,
                checks: [exited, exited, exited],
                candidates: [],
            },
        },
        4,
        'check-failed: check exited 1 after 2 repairs',
    ],
    [
        { _tag: 'finished', outcome: { ...context, _tag: 'quota', checks: [exited], candidates: [] } },
        3,
        'quota after 1 repair',
    ],
    [{ _tag: 'finished', outcome: { ...context, _tag: 'quota' } }, 3, 'quota'],
    [{ _tag: 'finished', outcome: { ...context, _tag: 'no-changes' } }, 4, 'no-changes'],
    [{ _tag: 'finished', outcome: { ...context, _tag: 'invalid-candidate' } }, 4, 'invalid-candidate'],
    [{ _tag: 'finished', outcome: { ...context, _tag: 'agent-error', reason: 'timeout' } }, 4, 'agent-error: timeout'],
    [
        { _tag: 'finished', outcome: { ...context, _tag: 'agent-error', reason: 'network' } },
        4,
        'agent-error: network (the agent VM could not reach the model endpoint; a private endpoint needs --dns or LOOPFAB_DNS)',
    ],
    [
        { _tag: 'finished', outcome: { ...context, _tag: 'gate-changed', path: 'package.json' } },
        4,
        'gate-changed: package.json',
    ],
    [
        { _tag: 'finished', outcome: { ...context, _tag: 'check-failed', check: exited } },
        4,
        'check-failed: check exited 1',
    ],
    [
        {
            _tag: 'finished',
            outcome: {
                ...context,
                _tag: 'check-failed',
                check: { _tag: 'timed-out', timeoutMs: 5, stdout: '', stderr: '' },
            },
        },
        4,
        'check-failed: check timed out after 5 ms',
    ],
    [
        { _tag: 'finished', outcome: { ...context, _tag: 'branch-conflict', check: { ...exited, exitCode: 0 } } },
        4,
        'branch-conflict: check exited 0',
    ],
    [
        { _tag: 'failed', failure: new StageFailure({ phase: 'check', operation: 'create-vm' }) },
        1,
        'build failed during check (create-vm)',
    ],
]

describe('run result', () => {
    it.each(cases)('maps %j to exit %i', (result, code, line) => {
        expect(exitCode(result)).toBe(code)
        expect(summary(result)).toBe(line)
    })
})

describe('candidate lines', () => {
    const first = {
        commit: 'c1',
        ref: 'refs/loopfab/candidates/build/fix-widget/c1',
        changedTests: [],
        dependencyFiles: [],
    }
    const last = {
        commit: 'c2',
        ref: 'refs/loopfab/candidates/build/fix-widget/c2',
        changedTests: ['src/__tests__/widget.test.ts', 'test/old.js'],
        dependencyFiles: [],
    }

    it('lists the changed tests and the kept candidate of an unpublished build', () => {
        expect(candidateLines([first, last], false)).toEqual([
            'changed existing tests:',
            '- src/__tests__/widget.test.ts',
            '- test/old.js',
            'candidate: refs/loopfab/candidates/build/fix-widget/c2',
        ])
    })

    it('lists only the changed tests of a published build', () => {
        expect(candidateLines([last], true)).toEqual([
            'changed existing tests:',
            '- src/__tests__/widget.test.ts',
            '- test/old.js',
        ])
    })

    it('lists the changed dependency files of a build', () => {
        expect(candidateLines([{ ...first, dependencyFiles: ['Cargo.lock', 'Cargo.toml'] }], true)).toEqual([
            'changed dependency files:',
            '- Cargo.lock',
            '- Cargo.toml',
        ])
    })

    it('prints nothing without candidates and the ref alone without changed tests', () => {
        expect(candidateLines([], false)).toEqual([])
        expect(candidateLines([first], false)).toEqual(['candidate: refs/loopfab/candidates/build/fix-widget/c1'])
    })
})
