import { randomBytes } from 'node:crypto'
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises'
import { dirname, isAbsolute, join, posix } from 'node:path'

import { Effect, Stream } from 'effect'

import { ExportRejected, InvalidSpec, RuntimeFailure } from '#/errors.ts'
import type { CommandTimeout, ExportReason } from '#/errors.ts'
import type { GuestEntry, Vm } from '#/sandbox.ts'

export interface ExportLimits {
    readonly maxEntries: number
    readonly maxFileBytes: number
    readonly maxTotalBytes: number
    readonly maxDepth: number
}

export const DEFAULT_EXPORT_LIMITS: ExportLimits = {
    maxEntries: 1000,
    maxFileBytes: 10 * 1024 * 1024,
    maxTotalBytes: 50 * 1024 * 1024,
    maxDepth: 16,
}

export interface ExportedFolder {
    readonly hostDirectory: string
    readonly files: number
    readonly bytes: number
}

export interface ExportedFile {
    readonly hostPath: string
    readonly bytes: number
}

type Failure = ExportRejected | InvalidSpec | RuntimeFailure

const MAX_NAME_BYTES = 255
// oxlint-disable-next-line no-control-regex
const CONTROL = /[\u{0}-\u{1F}\u{7F}]/u

const reject = (vm: Vm, path: string, reason: ExportReason, message: string) =>
    Effect.fail(new ExportRejected({ vm: vm.name, path, reason, message }))

const hostFailure = (vm: Vm) => (error: unknown) =>
    new RuntimeFailure({
        vm: vm.name,
        message: `host write failed: ${error instanceof Error ? error.message : String(error)}`,
    })

const nameProblem = (name: string): string | undefined => {
    if (['', '.', '..'].includes(name)) {
        return 'is empty, "." or ".."'
    }

    if (name.includes('/') || CONTROL.test(name)) {
        return 'contains "/" or a control character'
    }

    if (Buffer.byteLength(name) > MAX_NAME_BYTES) {
        return `is longer than ${MAX_NAME_BYTES} bytes`
    }

    return undefined
}

const tightenedLimits = (given: Partial<ExportLimits>): ExportLimits => ({
    maxEntries: Math.min(DEFAULT_EXPORT_LIMITS.maxEntries, given.maxEntries ?? Infinity),
    maxFileBytes: Math.min(DEFAULT_EXPORT_LIMITS.maxFileBytes, given.maxFileBytes ?? Infinity),
    maxTotalBytes: Math.min(DEFAULT_EXPORT_LIMITS.maxTotalBytes, given.maxTotalBytes ?? Infinity),
    maxDepth: Math.min(DEFAULT_EXPORT_LIMITS.maxDepth, given.maxDepth ?? Infinity),
})

const caseInsensitiveKey = (name: string) => name.normalize('NFC').toLowerCase()

const checkGuestPath = (path: string) =>
    path !== '/' && path.startsWith('/') && posix.normalize(path) === path
        ? Effect.void
        : Effect.fail(new InvalidSpec({ message: `"${path}" is not a normalized absolute guest path` }))

const checkHostTarget = (vm: Vm, hostPath: string) =>
    Effect.gen(function* () {
        if (!isAbsolute(hostPath)) {
            return yield* new InvalidSpec({ message: `"${hostPath}" is not an absolute host path` })
        }

        const exists = yield* Effect.tryPromise(() => lstat(hostPath)).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
        )

        if (exists) {
            return yield* reject(vm, hostPath, 'target-exists', `${hostPath} already exists`)
        }
    })

const findEntry = (vm: Vm, path: string) =>
    vm
        .listDirectory(posix.dirname(path))
        .pipe(Effect.map((entries) => entries.find((entry) => entry.name === posix.basename(path))))

const kindProblem = (vm: Vm, path: string, entry: GuestEntry) => {
    if (entry.kind === 'symlink') {
        return reject(vm, path, 'symlink', `${path} is a symbolic link`)
    }

    if (entry.kind === 'other') {
        return reject(vm, path, 'special', `${path} is not a regular file or folder`)
    }

    return Effect.void
}

const withTemporary = <A, E>(
    vm: Vm,
    target: string,
    fill: (temporaryPath: string) => Effect.Effect<A, E>,
): Effect.Effect<A, E | RuntimeFailure> => {
    const temporaryPath = `${target}.tmp-${randomBytes(6).toString('hex')}`

    return Effect.tryPromise({ try: () => mkdir(dirname(target), { recursive: true }), catch: hostFailure(vm) }).pipe(
        Effect.andThen(fill(temporaryPath)),
        Effect.tap(() => Effect.tryPromise({ try: () => rename(temporaryPath, target), catch: hostFailure(vm) })),
        Effect.onError(() => Effect.promise(() => rm(temporaryPath, { recursive: true, force: true }))),
    )
}

const copyFile = (
    vm: Vm,
    guestPath: string,
    hostPath: string,
    budget: { readonly maxFileBytes: number; readonly total?: { used: number; readonly max: number } },
) =>
    Effect.acquireUseRelease(
        Effect.tryPromise({ try: () => open(hostPath, 'wx', 0o644), catch: hostFailure(vm) }),
        (handle) => {
            let bytes = 0

            return Stream.runForEach(vm.readFile(guestPath), (chunk) =>
                Effect.gen(function* () {
                    bytes += chunk.byteLength

                    if (bytes > budget.maxFileBytes) {
                        return yield* reject(
                            vm,
                            guestPath,
                            'file-too-large',
                            `${guestPath} is over ${budget.maxFileBytes} bytes`,
                        )
                    }

                    if (budget.total !== undefined) {
                        budget.total.used += chunk.byteLength

                        if (budget.total.used > budget.total.max) {
                            return yield* reject(
                                vm,
                                guestPath,
                                'too-large',
                                `the output is over ${budget.total.max} bytes`,
                            )
                        }
                    }

                    yield* Effect.tryPromise({ try: () => handle.write(chunk), catch: hostFailure(vm) })
                }),
            ).pipe(Effect.map(() => bytes))
        },
        (handle) => Effect.promise(() => handle.close()),
    )

export const stopGuestProcesses = (vm: Vm): Effect.Effect<void, RuntimeFailure | CommandTimeout> =>
    Effect.gen(function* () {
        yield* vm.exec({ cmd: 'sh', args: ['-c', 'kill -KILL -1 2>/dev/null; true'], timeoutMs: 30_000 })

        const check = yield* vm.exec({ cmd: 'true', timeoutMs: 30_000 })

        if (check.exitCode !== 0) {
            return yield* new RuntimeFailure({
                vm: vm.name,
                message: 'the VM stopped answering after its processes were killed',
            })
        }
    })

interface Plan {
    readonly directories: string[]
    readonly files: { readonly relativePath: string; readonly size: number }[]
}

export const exportFolder = (
    vm: Vm,
    options: {
        readonly guestDirectory: string
        readonly hostDirectory: string
        readonly limits?: Partial<ExportLimits>
    },
): Effect.Effect<ExportedFolder, Failure> =>
    Effect.gen(function* () {
        const { guestDirectory, hostDirectory } = options
        const limits = tightenedLimits(options.limits ?? {})

        yield* checkGuestPath(guestDirectory)
        yield* checkHostTarget(vm, hostDirectory)

        const root = yield* findEntry(vm, guestDirectory)

        if (root === undefined || root.kind === 'file') {
            return yield* reject(vm, guestDirectory, 'missing', `${guestDirectory} does not exist or is not a folder`)
        }

        yield* kindProblem(vm, guestDirectory, root)

        const plan: Plan = { directories: [], files: [] }
        let entries = 0
        let listedBytes = 0

        const walk = (relativePath: string, depth: number): Effect.Effect<void, Failure> =>
            Effect.gen(function* () {
                const directory = relativePath === '' ? guestDirectory : posix.join(guestDirectory, relativePath)
                const listing = yield* vm.listDirectory(directory)
                const seen = new Map<string, string>()

                for (const entry of listing) {
                    const path = posix.join(directory, entry.name)
                    const problem = nameProblem(entry.name)

                    if (problem !== undefined) {
                        return yield* reject(vm, path, 'bad-name', `the name of ${JSON.stringify(path)} ${problem}`)
                    }

                    const key = caseInsensitiveKey(entry.name)
                    const clash = seen.get(key)

                    if (clash !== undefined) {
                        return yield* reject(vm, path, 'bad-name', `${path} and ${clash} differ only by letter case`)
                    }

                    seen.set(key, path)
                    yield* kindProblem(vm, path, entry)

                    if (depth > limits.maxDepth) {
                        return yield* reject(
                            vm,
                            path,
                            'too-deep',
                            `${path} is more than ${limits.maxDepth} levels deep`,
                        )
                    }

                    entries += 1

                    if (entries > limits.maxEntries) {
                        return yield* reject(
                            vm,
                            path,
                            'too-many-files',
                            `the output has more than ${limits.maxEntries} files and folders`,
                        )
                    }

                    const childPath = relativePath === '' ? entry.name : posix.join(relativePath, entry.name)

                    if (entry.kind === 'directory') {
                        plan.directories.push(childPath)
                        yield* walk(childPath, depth + 1)
                    } else {
                        if (entry.size > limits.maxFileBytes) {
                            return yield* reject(
                                vm,
                                path,
                                'file-too-large',
                                `${path} is over ${limits.maxFileBytes} bytes`,
                            )
                        }

                        listedBytes += entry.size

                        if (listedBytes > limits.maxTotalBytes) {
                            return yield* reject(
                                vm,
                                path,
                                'too-large',
                                `the output is over ${limits.maxTotalBytes} bytes`,
                            )
                        }

                        plan.files.push({ relativePath: childPath, size: entry.size })
                    }
                }
            })

        yield* walk('', 1)

        const total = { used: 0, max: limits.maxTotalBytes }

        yield* withTemporary(vm, hostDirectory, (temporaryPath) =>
            Effect.gen(function* () {
                yield* Effect.tryPromise({ try: () => mkdir(temporaryPath), catch: hostFailure(vm) })

                for (const directory of plan.directories) {
                    yield* Effect.tryPromise({
                        try: () => mkdir(join(temporaryPath, ...directory.split('/'))),
                        catch: hostFailure(vm),
                    })
                }

                for (const file of plan.files) {
                    yield* copyFile(
                        vm,
                        posix.join(guestDirectory, file.relativePath),
                        join(temporaryPath, ...file.relativePath.split('/')),
                        {
                            maxFileBytes: limits.maxFileBytes,
                            total,
                        },
                    )
                }
            }),
        )

        return { hostDirectory, files: plan.files.length, bytes: total.used }
    })

export const exportFile = (
    vm: Vm,
    options: { readonly guestPath: string; readonly hostPath: string; readonly maxBytes?: number },
): Effect.Effect<ExportedFile, Failure> =>
    Effect.gen(function* () {
        const { guestPath, hostPath } = options
        const maxBytes = options.maxBytes ?? DEFAULT_EXPORT_LIMITS.maxFileBytes

        yield* checkGuestPath(guestPath)
        yield* checkHostTarget(vm, hostPath)

        const entry = yield* findEntry(vm, guestPath)

        if (entry === undefined || entry.kind === 'directory') {
            return yield* reject(vm, guestPath, 'missing', `${guestPath} does not exist or is not a file`)
        }

        yield* kindProblem(vm, guestPath, entry)

        if (entry.size > maxBytes) {
            return yield* reject(vm, guestPath, 'file-too-large', `${guestPath} is over ${maxBytes} bytes`)
        }

        const bytes = yield* withTemporary(vm, hostPath, (temporaryPath) =>
            copyFile(vm, guestPath, temporaryPath, { maxFileBytes: maxBytes }),
        )

        return { hostPath, bytes }
    })
