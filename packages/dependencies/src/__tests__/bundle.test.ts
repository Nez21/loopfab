import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { checkBundle } from '../bundle.ts'

import { END, makeTar, rawEntry, unpackTar, writeTar } from './tar.ts'

const CACHE = ['/opt/pnpm-store']
const POSIX_MAGIC = 'ustar\u{0}00'
const FILE = rawEntry({ kind: '0', name: 'opt/pnpm-store/x', data: Buffer.from('x') })
const EVIL = rawEntry({ kind: '0', name: 'home/agent/.profile', data: Buffer.from('evil') })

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

    it.effect('PAX size record: refuses a bundle from which tar unpacks a hidden file', (context) =>
        Effect.gen(function* () {
            const archive = writeTar(
                context,
                rawEntry({ kind: 'x', name: 'pax', data: Buffer.from('10 size=0\n'), magic: POSIX_MAGIC }),
                rawEntry({ kind: '0', name: 'opt/pnpm-store/x', data: EVIL, magic: POSIX_MAGIC }),
                END,
            )

            expect(existsSync(join(unpackTar(archive), 'home/agent/.profile'))).toBe(true)
            expect((yield* Effect.flip(checkBundle(archive, CACHE)))._tag).toBe('BundleRefused')
        }),
    )

    it.effect.each([
        [
            'a PAX header',
            [rawEntry({ kind: 'x', name: 'pax', data: Buffer.from('10 size=0\n') }), FILE, END],
            'regular',
        ],
        [
            'a PAX path',
            [rawEntry({ kind: 'x', name: 'pax', data: Buffer.from('25 path=opt/pnpm-store/y\n') }), FILE, END],
            'regular',
        ],
        ['a global PAX header', [rawEntry({ kind: 'g', name: 'pax', data: Buffer.alloc(0) }), FILE, END], 'regular'],
        [
            'a POSIX header',
            [rawEntry({ kind: '0', name: 'opt/pnpm-store/x', data: Buffer.alloc(0), magic: POSIX_MAGIC }), END],
            'GNU',
        ],
        ['a file after the end marker', [FILE, END, EVIL, END], 'after the end marker'],
        ['a folder', [rawEntry({ kind: '5', name: 'opt/pnpm-store/d/', data: Buffer.alloc(0) }), END], 'regular'],
        [
            'a file name with a slash at the end',
            [rawEntry({ kind: '0', name: 'opt/pnpm-store/d/', data: Buffer.alloc(0) }), END],
            'regular',
        ],
        [
            'a long name without a file',
            [FILE, rawEntry({ kind: 'L', name: '././@LongLink', data: Buffer.from('opt/pnpm-store/y\0') }), END],
            'long name',
        ],
        ['no end marker', [FILE], 'end marker'],
        ['data shorter than its size', [FILE.subarray(0, 512 + 100)], 'truncated'],
    ] as const)('refuses %s', ([, parts, reason], context) =>
        Effect.gen(function* () {
            const error = yield* Effect.flip(checkBundle(writeTar(context, ...parts), CACHE))

            expect(error.reason).toContain(reason)
        }),
    )

    it.effect('reads a long name up to its first NUL byte, as tar does', (context) =>
        Effect.gen(function* () {
            const archive = writeTar(
                context,
                rawEntry({
                    kind: 'L',
                    name: '././@LongLink',
                    data: Buffer.from('home/agent/.profile\0/../../opt/pnpm-store/x\0'),
                }),
                FILE,
                END,
            )

            expect(readFileSync(join(unpackTar(archive), 'home/agent/.profile'), 'utf8')).toBe('x')
            expect((yield* Effect.flip(checkBundle(archive, CACHE))).reason).toContain('/home/agent/.profile')
        }),
    )
})
