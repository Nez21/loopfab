import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { Sandbox, SandboxLive, WORK, SOURCE, cloneWorkspace } from '@loopfab/sandbox'
import { Effect } from 'effect'

import { applyDelta, deltaMount } from '../delta.ts'
import { prepareDependencies } from '../prepare.ts'

// Fetches the dependency delta of a real commit in a registry-only VM, then unpacks it in an offline VM and runs a
// check there. Set LOOPFAB_DEPENDENCIES_SMOKE=1, the image (pinned by digest), the source repository and the commit.
const isEnabled = process.env['LOOPFAB_DEPENDENCIES_SMOKE'] === '1'
const image = process.env['LOOPFAB_DEPENDENCIES_SMOKE_IMAGE'] ?? ''
const source = process.env['LOOPFAB_DEPENDENCIES_SMOKE_SOURCE'] ?? ''
const commit = process.env['LOOPFAB_DEPENDENCIES_SMOKE_COMMIT'] ?? ''
const check =
    process.env['LOOPFAB_DEPENDENCIES_SMOKE_CHECK'] ?? 'pnpm install --offline --frozen-lockfile --trust-lockfile'

const settings = {
    key: ['pnpm-lock.yaml', 'pnpm-workspace.yaml', '**/package.json'],
    cache: ['/opt/pnpm-store'],
    fetch: {
        command: 'pnpm fetch --frozen-lockfile',
        allow: [{ host: 'registry.npmjs.org', port: 443 }],
        timeoutMs: 900_000,
        resources: { cpus: 4, memoryMib: 4096 },
    },
}

const seconds = (start: number) => ((performance.now() - start) / 1000).toFixed(1)

describe.skipIf(!isEnabled)('dependency delta smoke', () => {
    it.live(
        'fetches once, reuses the cached delta and installs offline',
        () =>
            Effect.gen(function* () {
                const root = mkdtempSync(join(tmpdir(), 'loopfab-dependencies-smoke-'))
                yield* Effect.addFinalizer(() => Effect.sync(() => rmSync(root, { recursive: true, force: true })))
                const input = { settings, root }

                let start = performance.now()
                const first = yield* prepareDependencies(input, image, source, commit)
                console.log(`fetch: ${seconds(start)} s`)
                expect(first).toMatchObject({ _tag: 'ready', fetched: true })

                start = performance.now()
                const second = yield* prepareDependencies(input, image, source, commit)
                console.log(`cached: ${seconds(start)} s`)
                expect(second).toMatchObject({ _tag: 'ready', fetched: false })

                if (first._tag !== 'ready') {
                    return
                }

                const sandbox = yield* Sandbox
                const vm = yield* sandbox.create({
                    label: 'dependencies-smoke',
                    image,
                    mounts: [{ host: source, guest: SOURCE }, deltaMount(first.delta)],
                    cpus: 4,
                    memoryMib: 8192,
                })
                start = performance.now()
                yield* cloneWorkspace(vm, commit)
                console.log(`clone: ${seconds(start)} s`)
                start = performance.now()
                yield* applyDelta(vm, first.delta)
                console.log(`apply: ${seconds(start)} s`)
                start = performance.now()
                const result = yield* vm.exec({ cmd: 'sh', args: ['-c', check], cwd: WORK, timeoutMs: 1_800_000 })
                console.log(`check: ${seconds(start)} s, exit ${result.exitCode}\n${result.stdout}\n${result.stderr}`)
                expect(result.exitCode).toBe(0)
            }).pipe(Effect.scoped, Effect.provide(SandboxLive)),
        3_600_000,
    )
})
