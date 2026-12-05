import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { preflight } from '../preflight.ts'

import { okProbe } from './fake-sdk.ts'

describe('host preflight', () => {
    it.effect('Linux host without KVM fails before touching the runtime', () =>
        Effect.gen(function* () {
            let runtimeCalls = 0
            const error = yield* Effect.flip(
                preflight({
                    ...okProbe,
                    kvmUsable: async () => false,
                    ensureRuntime: async () => {
                        runtimeCalls += 1

                        return { msbPath: '', origin: '' }
                    },
                }),
            )

            expect(error._tag).toBe('HostUnsupported')
            expect(error.reason).toContain('/dev/kvm')
            expect(runtimeCalls).toBe(0)
        }),
    )

    it.effect('Unsupported platform', () =>
        Effect.gen(function* () {
            const intelMac = yield* Effect.flip(preflight({ ...okProbe, platform: 'darwin', arch: 'x64' }))
            const windows = yield* Effect.flip(preflight({ ...okProbe, platform: 'win32', arch: 'x64' }))

            expect(intelMac.reason).toMatch(/darwin\/x64 is not supported/)
            expect(windows.reason).toMatch(/win32\/x64 is not supported/)
        }),
    )

    it.effect('Supported host reports the runtime', () =>
        Effect.gen(function* () {
            const info = yield* preflight(okProbe)

            expect(info).toEqual({
                platform: 'linux',
                arch: 'x64',
                runtime: { msbPath: '/usr/bin/msb', origin: 'installed' },
            })
        }),
    )

    it.effect('a runtime that cannot be prepared is HostUnsupported', () =>
        Effect.gen(function* () {
            const error = yield* Effect.flip(
                preflight({
                    ...okProbe,
                    ensureRuntime: async () => {
                        throw new Error('download blocked')
                    },
                }),
            )

            expect(error.reason).toMatch(/download blocked/)
        }),
    )
})
