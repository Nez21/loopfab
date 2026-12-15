import { writeFileSync } from 'node:fs'

import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { checkBundle } from '../bundle.ts'

import { makeTar } from './tar.ts'

const CACHE = ['/opt/pnpm-store']

describe('checkBundle', () => {
    it.effect('accepts regular files under the cache folders, including long names', (context) =>
        Effect.gen(function* () {
            const long = `opt/pnpm-store/v11/files/${'a'.repeat(120)}/index.js`
            const archive = makeTar(context, [
                { path: 'opt/pnpm-store/v11/index.db', data: 'db' },
                { path: long, data: 'x' },
            ])

            expect(yield* checkBundle(archive, CACHE)).toBe(2)
        }),
    )

    it.effect('Bundle path outside the cache folders: refused', (context) =>
        Effect.gen(function* () {
            const archive = makeTar(context, [
                { path: 'opt/pnpm-store/v11/index.db', data: 'db' },
                { path: 'etc/profile', data: 'export PATH=/evil' },
            ])
            const error = yield* Effect.flip(checkBundle(archive, CACHE))

            expect(error).toMatchObject({ _tag: 'BundleRefused' })
            expect(error.reason).toContain('/etc/profile')
        }),
    )

    it.effect('refuses a folder that only shares a prefix with a cache folder', (context) =>
        Effect.gen(function* () {
            const archive = makeTar(context, [{ path: 'opt/pnpm-store-evil/x', data: 'x' }])

            expect((yield* Effect.flip(checkBundle(archive, CACHE)))._tag).toBe('BundleRefused')
        }),
    )

    it.effect('refuses a symlink', (context) =>
        Effect.gen(function* () {
            const archive = makeTar(context, [{ path: 'opt/pnpm-store/link', link: '/etc/passwd' }])
            const error = yield* Effect.flip(checkBundle(archive, CACHE))

            expect(error.reason).toContain('not a regular file')
        }),
    )

    it.effect('accepts an empty bundle', (context) =>
        Effect.gen(function* () {
            const archive = makeTar(context, [{ path: 'opt/pnpm-store/x', data: 'x' }])
            writeFileSync(archive, Buffer.alloc(10_240))

            expect(yield* checkBundle(archive, CACHE)).toBe(0)
        }),
    )

    it.effect('refuses a file that is not a tar', (context) =>
        Effect.gen(function* () {
            const archive = makeTar(context, [{ path: 'opt/pnpm-store/x', data: 'x' }])
            writeFileSync(archive, 'x'.repeat(2048))

            expect((yield* Effect.flip(checkBundle(archive, CACHE)))._tag).toBe('BundleRefused')
        }),
    )
})
