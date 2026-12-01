import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { Effect, Redacted } from 'effect'

import { resolveSpec, validateSpec } from '#/spec.ts'

const DIGEST = `alpine/git@sha256:${'a'.repeat(64)}`

const invalidMessage = (input: unknown, shouldResolve = false) =>
    (shouldResolve ? resolveSpec(input) : validateSpec(input)).pipe(
        Effect.flip,
        Effect.map((error) => error.message),
    )

describe('image by reference', () => {
    it.effect('Digest-pinned image is accepted', () =>
        Effect.gen(function* () {
            const spec = yield* validateSpec({ label: 'build', image: DIGEST })

            expect(spec.image).toBe(DIGEST)
            expect(spec.mounts).toEqual([])
            expect(spec.allow).toEqual([])
        }),
    )

    it.effect('Tag-only image is invalid unless unpinned images are allowed', () =>
        Effect.gen(function* () {
            expect(yield* invalidMessage({ label: 'build', image: 'node:24' })).toMatch(/not pinned by digest/)

            const spec = yield* validateSpec({ label: 'build', image: 'node:24', allowUnpinned: true })
            expect(spec.image).toBe('node:24')
        }),
    )
})

describe('spec shape', () => {
    it.effect('rejects unknown keys and bad labels', () =>
        Effect.gen(function* () {
            expect(yield* invalidMessage({ label: 'build', image: DIGEST, privileged: true })).toMatch(/privileged/)
            expect(yield* invalidMessage({ label: 'Build_1', image: DIGEST })).toBeTruthy()
        }),
    )

    it.effect('Relative or missing host path is invalid', () =>
        Effect.gen(function* () {
            expect(
                yield* invalidMessage({ label: 'b', image: DIGEST, mounts: [{ host: 'repo', guest: '/source' }] }),
            ).toMatch(/not absolute/)

            const missing = join(tmpdir(), 'loopfab-no-such-dir')
            expect(
                yield* invalidMessage(
                    { label: 'b', image: DIGEST, mounts: [{ host: missing, guest: '/source' }] },
                    true,
                ),
            ).toMatch(/not an existing directory/)
        }),
    )

    it.effect('mounts default to read-only and guest paths must be distinct and absolute', () =>
        Effect.gen(function* () {
            const host = mkdtempSync(join(tmpdir(), 'loopfab-spec-'))
            const spec = yield* resolveSpec({ label: 'b', image: DIGEST, mounts: [{ host, guest: '/source' }] })

            expect(spec.mounts).toEqual([{ host, guest: '/source', writable: false }])
            expect(
                yield* invalidMessage({
                    label: 'b',
                    image: DIGEST,
                    mounts: [
                        { host, guest: '/x' },
                        { host, guest: '/x' },
                    ],
                }),
            ).toMatch(/mounted twice/)
            expect(yield* invalidMessage({ label: 'b', image: DIGEST, mounts: [{ host, guest: '/x/' }] })).toMatch(
                /trailing slash/,
            )
            expect(yield* invalidMessage({ label: 'b', image: DIGEST, mounts: [{ host, guest: 'x' }] })).toMatch(
                /normalized absolute/,
            )
        }),
    )
})

const withGuest = (guest: string) => ({ label: 'b', image: DIGEST, mounts: [{ host: '/nowhere', guest }] })

describe('reserved bundle folder', () => {
    it.effect('Mount over the reserved bundle folder is invalid', () =>
        Effect.gen(function* () {
            for (const guest of ['/tmp', '/tmp/loopfab', '/tmp/loopfab/x']) {
                expect(yield* invalidMessage(withGuest(guest))).toMatch(/overlaps \/tmp\/loopfab, which is reserved/)
            }

            for (const guest of ['/tmp/', '/tmp/loopfab/']) {
                expect(yield* invalidMessage(withGuest(guest))).toMatch(/trailing slash/)
            }
        }),
    )

    it.effect('Mount next to the reserved bundle folder is accepted', () =>
        Effect.gen(function* () {
            for (const guest of ['/tmp/loopfab-cache', '/tmp/other']) {
                const spec = yield* validateSpec(withGuest(guest))

                expect(spec.mounts.map((mount) => mount.guest)).toEqual([guest])
            }
        }),
    )
})

describe('one secret bound to one host', () => {
    const secret = { env: 'OPENAI_API_KEY', value: Redacted.make('sk-very-secret'), host: 'gateway.example' }

    it.effect('Secret host not allowed by the network policy is invalid', () =>
        Effect.gen(function* () {
            const message = yield* invalidMessage({ label: 'b', image: DIGEST, secret })

            expect(message).toMatch(/gateway\.example.*not an allowed host/)
            expect(message).not.toContain('sk-very-secret')
        }),
    )

    it.effect('accepts a secret whose host is allowed, and rejects a clashing plain env var', () =>
        Effect.gen(function* () {
            const allow = [{ host: 'gateway.example', port: 443 }]
            const spec = yield* validateSpec({ label: 'b', image: DIGEST, allow, secret })

            expect(spec.secret?.host).toBe('gateway.example')
            expect(
                yield* invalidMessage({ label: 'b', image: DIGEST, allow, secret, env: { OPENAI_API_KEY: 'x' } }),
            ).toMatch(/also set as a plain/)
        }),
    )

    it.effect('Secret value never logged: a decode failure does not echo the value', () =>
        Effect.gen(function* () {
            const message = yield* invalidMessage({
                label: 'b',
                image: DIGEST,
                secret: { ...secret, host: 'Not A Host' },
            })

            expect(message).not.toContain('sk-very-secret')
        }),
    )
})
