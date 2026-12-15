import { createHash, randomBytes } from 'node:crypto'
import { lstat, mkdir, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import { Sandbox, SOURCE, WORK, cloneWorkspace, exportFile } from '@loopfab/sandbox'
import type { AllowedHost, Mount, Vm } from '@loopfab/sandbox'
import { Effect } from 'effect'

import { checkBundle } from './bundle.ts'
import { ApplyFailed, CacheFailed, FetchFailed } from './errors.ts'

export interface DependencySettings {
    readonly key: readonly string[]
    readonly cache: readonly string[]
    readonly fetch: {
        readonly command: string
        readonly allow: readonly AllowedHost[]
        readonly timeoutMs: number
        readonly resources: { readonly cpus?: number; readonly memoryMib?: number }
    }
}

export const DEFAULT_FETCH_TIMEOUT_SECONDS = 900

// Where a VM sees the folder that holds its delta.
export const DELTA_GUEST = '/loopfab-dependencies'

const MARKER = '/tmp/loopfab-dependencies.marker'
const BUNDLE = '/tmp/loopfab-dependencies.tar'
const MAX_BUNDLE_BYTES = 4 * 1024 * 1024 * 1024
const MAX_OUTPUT_BYTES = 64 * 1024
const STDERR_CAP = 4096

// Files under the cache folders that the fetch command wrote, as one tar with paths relative to `/`.
const PACK = `set -eu
list=/tmp/loopfab-dependencies.list
: > "$list"
for folder in "$@"; do
    if [ -d "$folder" ]; then find "$folder" -type f -newer ${MARKER} -print0 >> "$list"; fi
done
tar --null --no-recursion --format=gnu -cf ${BUNDLE} -T "$list" 2>/dev/null`

export const defaultCacheRoot = () => join(homedir(), '.cache', 'loopfab', 'dependencies')

const imageDigest = (image: string) =>
    /@sha256:([0-9a-f]{64})$/.exec(image)?.[1] ?? createHash('sha256').update(image).digest('hex')

// The host path of the delta for an image and key; deltas depend on what the image already holds.
export const deltaPath = (root: string, image: string, key: string) => join(root, imageDigest(image), `${key}.tar`)

// The read-only mount a VM needs before `applyDelta`.
export const deltaMount = (delta: string): Mount => ({ host: dirname(delta), guest: DELTA_GUEST })

const cacheFailure = (path: string) => (error: unknown) =>
    new CacheFailed({ path, message: error instanceof Error ? error.message : String(error) })

const exists = (path: string) =>
    Effect.tryPromise(() => lstat(path)).pipe(
        Effect.map((stat) => stat.isFile()),
        Effect.orElseSucceed(() => false),
    )

const capped = (value: string) => (value.length > STDERR_CAP ? `${value.slice(-STDERR_CAP)}` : value)

const runFetch = Effect.fnUntraced(function* (
    input: {
        readonly settings: DependencySettings
        readonly image: string
        readonly source: string
        readonly commit: string
    },
    incoming: string,
) {
    const { settings } = input
    const sandbox = yield* Sandbox
    const vm = yield* sandbox.create({
        label: 'dependencies',
        image: input.image,
        mounts: [{ host: input.source, guest: SOURCE }],
        allow: settings.fetch.allow,
        ...settings.fetch.resources,
    })
    yield* cloneWorkspace(vm, input.commit)
    yield* vm.exec({ cmd: 'sh', args: ['-c', `: > ${MARKER}`] })

    const command = settings.fetch.command
    const result = yield* vm
        .exec({
            cmd: 'sh',
            args: ['-c', command],
            cwd: WORK,
            timeoutMs: settings.fetch.timeoutMs,
            maxOutputBytes: MAX_OUTPUT_BYTES,
        })
        .pipe(
            Effect.catchTag('CommandTimeout', ({ stdout, stderr }) =>
                Effect.fail(
                    new FetchFailed({
                        command,
                        exitCode: undefined,
                        timedOut: true,
                        stdout: capped(stdout),
                        stderr: capped(stderr),
                    }),
                ),
            ),
        )

    if (result.exitCode !== 0) {
        return yield* new FetchFailed({
            command,
            exitCode: result.exitCode,
            timedOut: false,
            stdout: capped(result.stdout),
            stderr: capped(result.stderr),
        })
    }

    const packed = yield* vm.exec({ cmd: 'sh', args: ['-c', PACK, 'pack', ...settings.cache] })

    if (packed.exitCode !== 0) {
        return yield* new CacheFailed({ path: BUNDLE, message: `packing the delta exited with ${packed.exitCode}` })
    }

    yield* exportFile(vm, { guestPath: BUNDLE, hostPath: incoming, maxBytes: MAX_BUNDLE_BYTES })
})

// Returns the cached delta for the image and key, fetching it first in a VM that reaches only `fetch.allow` when it
// is missing. The VM clones `commit` from `source`, runs the fetch command and exports the files it wrote under the
// cache folders. A bundle is checked before it is stored.
export const ensureDelta = Effect.fnUntraced(function* (input: {
    readonly settings: DependencySettings
    readonly image: string
    readonly source: string
    readonly commit: string
    readonly key: string
    readonly root: string
}) {
    const target = deltaPath(input.root, input.image, input.key)

    if (yield* exists(target)) {
        return { path: target, fetched: false } as const
    }

    yield* Effect.tryPromise({ try: () => mkdir(dirname(target), { recursive: true }), catch: cacheFailure(target) })

    const incoming = `${target}.incoming-${randomBytes(6).toString('hex')}`
    const discard = Effect.promise(() => rm(incoming, { force: true }))

    yield* Effect.scoped(runFetch(input, incoming)).pipe(
        Effect.andThen(checkBundle(incoming, input.settings.cache)),
        Effect.andThen(Effect.tryPromise({ try: () => rename(incoming, target), catch: cacheFailure(target) })),
        Effect.onError(() => discard),
    )

    return { path: target, fetched: true } as const
})

// Unpacks a delta into the VM as the image's user. The VM must have `deltaMount(delta)`.
export const applyDelta = (vm: Vm, delta: string) =>
    vm
        .exec({ cmd: 'tar', args: ['-x', '-f', `${DELTA_GUEST}/${basename(delta)}`, '-C', '/', '--no-same-owner'] })
        .pipe(
            Effect.flatMap((result) =>
                result.exitCode === 0
                    ? Effect.void
                    : Effect.fail(
                          new ApplyFailed({ vm: vm.name, exitCode: result.exitCode, stderr: capped(result.stderr) }),
                      ),
            ),
        )
