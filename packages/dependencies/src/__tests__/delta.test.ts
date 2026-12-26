import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { Sandbox } from '@loopfab/sandbox'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import type { FakeOptions, FakeReply } from '@loopfab/sandbox/testing'
import { Effect } from 'effect'
import type { TestContext } from 'vitest'

import { DELTA_GUEST, applyDelta, deltaMount, deltaPath, ensureDelta } from '../delta.ts'
import type { DependencySettings } from '../delta.ts'

import { makeTar, tarText } from './tar.ts'

const IMAGE = `fixture@sha256:${'0'.repeat(64)}`
const KEY = 'a'.repeat(64)
const COMMIT = 'c'.repeat(40)
const BUNDLE = '/tmp/loopfab-dependencies.tar'

const SETTINGS: DependencySettings = {
    key: ['pnpm-lock.yaml'],
    cache: ['/opt/pnpm-store'],
    fetch: {
        command: 'pnpm fetch --frozen-lockfile',
        allow: [{ host: 'registry.npmjs.org', port: 443 }],
        timeoutMs: 60_000,
        resources: { cpus: 2 },
    },
}

const setup = (context: TestContext, fetch: FakeReply, files: FakeOptions['files'] = {}) => {
    const root = mkdtempSync(join(tmpdir(), 'loopfab-deltas-'))
    context.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const source = join(root, 'source.git')
    mkdirSync(source)
    const fake = makeSandboxFake({
        scripts: [
            { argv: ['git'], reply: {} },
            { argv: ['rm'], reply: {} },
            { argv: ['sh', '-c'], reply: {} },
            { argv: ['true'], reply: {} },
            { argv: ['sh', '-c', SETTINGS.fetch.command], reply: fetch },
        ],
        files,
    })
    const run = ensureDelta({
        settings: SETTINGS,
        image: IMAGE,
        source,
        commit: COMMIT,
        key: KEY,
        root: join(root, 'cache'),
    })

    return { fake, root, target: deltaPath(join(root, 'cache'), IMAGE, KEY), run: run.pipe(Effect.provide(fake.layer)) }
}

const leftovers = (target: string) => (existsSync(dirname(target)) ? readdirSync(dirname(target)) : [])

describe('ensureDelta', () => {
    it.effect('New package: fetches in a registry-only VM and stores the bundle', (context) =>
        Effect.gen(function* () {
            const archive = makeTar(context, [
                { path: 'opt/pnpm-store/v11/files/00/kleur', data: 'kleur' },
                { path: 'opt/pnpm-store/v11/index.db', data: 'db' },
            ])
            const { fake, target, run } = setup(context, {}, { [BUNDLE]: tarText(archive) })

            expect(yield* run).toEqual({ path: target, fetched: true })
            expect(readFileSync(target, 'latin1')).toBe(tarText(archive))
            expect(target).toContain(`${'0'.repeat(64)}/${KEY}.tar`)

            const created = fake.events.find((event) => event._tag === 'Created')
            expect(created?._tag === 'Created' && created.spec).toMatchObject({
                image: IMAGE,
                allow: SETTINGS.fetch.allow,
                secret: undefined,
                cpus: 2,
            })
            const fetch = fake.commands().find((command) => command.args?.[1] === SETTINGS.fetch.command)
            expect(fetch).toMatchObject({ cwd: '/work', timeoutMs: 60_000 })
            const pack = fake.commands().find((command) => command.args?.at(-2) === 'pack')
            expect(pack?.args?.at(-1)).toBe('/opt/pnpm-store')

            const steps = fake.commands().map((command) => command.args?.[1] ?? '')
            const stopped = steps.findIndex((step) => step.includes('kill -KILL -1'))
            expect(stopped).toBeGreaterThan(steps.indexOf(SETTINGS.fetch.command))
            expect(stopped).toBeLessThan(steps.findIndex((step) => step.includes('--format=gnu')))
        }),
    )

    it.effect('Cached delta: no fetch VM starts', (context) =>
        Effect.gen(function* () {
            const { fake, target, run } = setup(context, {})
            mkdirSync(dirname(target), { recursive: true })
            writeFileSync(target, readFileSync(makeTar(context, [{ path: 'opt/pnpm-store/x', data: 'x' }])))

            expect(yield* run).toEqual({ path: target, fetched: false })
            expect(fake.events).toEqual([])
        }),
    )

    it.effect('Stored bundle is refused: fetched again and replaced', (context) =>
        Effect.gen(function* () {
            const archive = makeTar(context, [{ path: 'opt/pnpm-store/x', data: 'new' }])
            const { target, run } = setup(context, {}, { [BUNDLE]: tarText(archive) })
            mkdirSync(dirname(target), { recursive: true })
            writeFileSync(target, readFileSync(makeTar(context, [{ path: 'opt/old-store/x', data: 'old' }])))

            expect(yield* run).toEqual({ path: target, fetched: true })
            expect(readFileSync(target, 'latin1')).toBe(tarText(archive))
            expect(leftovers(target)).toEqual([`${KEY}.tar`])
        }),
    )

    it.effect('Fetch fails: no bundle is stored and the output is returned', (context) =>
        Effect.gen(function* () {
            const { target, run } = setup(context, { exitCode: 1, stderr: 'ERR_PNPM_NO_MATURE_MATCHING_VERSION' })
            const error = yield* Effect.flip(run)

            expect(error).toMatchObject({ _tag: 'FetchFailed', exitCode: 1, timedOut: false })
            expect(error._tag === 'FetchFailed' && error.stderr).toContain('NO_MATURE')
            expect(leftovers(target)).toEqual([])
        }),
    )

    it.effect('Fetch times out: a fetch failure', (context) =>
        Effect.gen(function* () {
            const { target, run } = setup(context, { hang: true })
            const error = yield* Effect.flip(run)

            expect(error).toMatchObject({ _tag: 'FetchFailed', timedOut: true })
            expect(leftovers(target)).toEqual([])
        }),
    )

    it.effect('Bundle path outside the cache folders: refused and not stored', (context) =>
        Effect.gen(function* () {
            const archive = makeTar(context, [{ path: 'etc/profile', data: 'x' }])
            const { target, run } = setup(context, {}, { [BUNDLE]: tarText(archive) })
            const error = yield* Effect.flip(run)

            expect(error._tag).toBe('BundleRefused')
            expect(leftovers(target)).toEqual([])
        }),
    )
})

const vmWith = (reply: FakeReply) =>
    Effect.gen(function* () {
        const sandbox = yield* Sandbox
        const delta = join(tmpdir(), 'image', `${KEY}.tar`)

        return yield* sandbox.create({
            label: 'check',
            image: IMAGE,
            mounts: [{ ...deltaMount(delta), host: tmpdir() }],
        })
    }).pipe(Effect.provide(makeSandboxFake({ scripts: [{ argv: ['tar'], reply }] }).layer))

describe('applyDelta', () => {
    it.effect('unpacks the bundle from the mounted folder into /', () =>
        Effect.scoped(
            Effect.gen(function* () {
                const vm = yield* vmWith({})

                yield* applyDelta(vm, `/somewhere/${KEY}.tar`)
            }),
        ),
    )

    it.effect('a failed unpack is an ApplyFailed', () =>
        Effect.scoped(
            Effect.gen(function* () {
                const vm = yield* vmWith({ exitCode: 2, stderr: 'Cannot open' })
                const error = yield* Effect.flip(applyDelta(vm, `/somewhere/${KEY}.tar`))

                expect(error).toMatchObject({ _tag: 'ApplyFailed', exitCode: 2, stderr: 'Cannot open' })
                expect(DELTA_GUEST).toBe('/loopfab-dependencies')
            }),
        ),
    )
})
