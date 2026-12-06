import { describe, expect, it } from '@effect/vitest'
import { RuntimeFailure, WorkspaceError } from '@loopfab/sandbox'

import { stageFailure, fromNode, fromSandbox, sanitizeDetail } from '../failure.ts'

describe('failure diagnostics', () => {
    it('replaces control characters but keeps newlines and tabs', () => {
        expect(sanitizeDetail('fatal:\u{1B}[31m bad\r\n\tref\0\u{9B}\n')).toBe('fatal:�[31m bad�\n\tref��')
    })

    it('keeps the last 2000 characters without splitting a code point', () => {
        const detail = sanitizeDetail(`${'x'.repeat(10)}${'😀'.repeat(1999)}end`)

        expect([...detail]).toHaveLength(2000)
        expect(detail.startsWith('😀')).toBe(true)
        expect(detail.endsWith('😀end')).toBe(true)
    })

    it('omits empty diagnostics', () => {
        expect(stageFailure('input', 'resolve-base', { detail: ' \n' })).not.toHaveProperty('detail')
        expect(stageFailure('input', 'resolve-base')).not.toHaveProperty('exitCode')
    })

    it('carries sandbox exit codes and guest error output', () => {
        const failure = fromSandbox(
            'capture',
            'clone-workspace',
        )(
            new WorkspaceError({
                vm: 'agent',
                step: 'clone',
                exitCode: 128,
                stderr: 'fatal: repository not found\n',
                message: 'git clone failed',
            }),
        )

        expect(failure).toMatchObject({ exitCode: 128, detail: 'git clone failed\nfatal: repository not found' })
        expect(
            fromSandbox('check', 'run-check')(new RuntimeFailure({ vm: 'check', message: 'vm exited' })),
        ).toMatchObject({ detail: 'vm exited' })
    })

    it('reports Node errors by code or signal, not message', () => {
        const spawn = Object.assign(new Error('spawn git ENOENT /secret/path'), { code: 'ENOENT' })
        const killed = Object.assign(new Error('Command failed: git fetch /secret/path'), { signal: 'SIGKILL' })

        expect(fromNode('scratch', 'create-directory')(spawn).detail).toBe('ENOENT')
        expect(fromNode('input', 'resolve-base')(killed).detail).toBe('terminated by SIGKILL')
        expect(fromNode('input', 'resolve-base')('not an error')).not.toHaveProperty('detail')
    })
})
