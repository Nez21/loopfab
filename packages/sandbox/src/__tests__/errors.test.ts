import { describe, expect, it } from 'vitest'

import {
    CommandTimeout,
    CreateFailed,
    ExportRejected,
    HostUnsupported,
    InvalidSpec,
    RuntimeFailure,
    WorkspaceError,
} from '../errors.ts'

describe('typed failures', () => {
    it('each error carries its tag and fields', () => {
        const cases = [
            [new HostUnsupported({ reason: 'r' }), 'HostUnsupported', { reason: 'r' }],
            [new InvalidSpec({ message: 'm' }), 'InvalidSpec', { message: 'm' }],
            [new CreateFailed({ vm: 'v', message: 'm' }), 'CreateFailed', { vm: 'v', message: 'm' }],
            [
                new CommandTimeout({ vm: 'v', command: 'c', timeoutMs: 1, stdout: 'o', stderr: 'e' }),
                'CommandTimeout',
                { vm: 'v', command: 'c', timeoutMs: 1, stdout: 'o', stderr: 'e' },
            ],
            [new RuntimeFailure({ vm: 'v', message: 'm' }), 'RuntimeFailure', { vm: 'v', message: 'm' }],
            [
                new WorkspaceError({ vm: 'v', step: 'commit', exitCode: 128, stderr: 'e', message: 'm' }),
                'WorkspaceError',
                { vm: 'v', step: 'commit', exitCode: 128, stderr: 'e', message: 'm' },
            ],
            [
                new ExportRejected({ vm: 'v', path: '/artifacts/l', reason: 'symlink', message: 'm' }),
                'ExportRejected',
                { vm: 'v', path: '/artifacts/l', reason: 'symlink', message: 'm' },
            ],
        ] as const

        for (const [error, tag, fields] of cases) {
            expect(error).toBeInstanceOf(Error)
            expect(error._tag).toBe(tag)
            expect(error).toMatchObject(fields)
        }
    })
})
