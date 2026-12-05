import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'
import type { TestContext } from 'vitest'

import { exportFile, exportFolder, stopGuestProcesses } from '../output.ts'

import { makeHostVm } from './host-vm.ts'

const setup = (context: TestContext, script: string) => {
    const host = makeHostVm(context)
    host.runShell('/', `mkdir -p ${host.host('/artifacts')} && cd ${host.host('/artifacts')} && ${script}`)

    return { ...host, target: join(host.root, 'out', 'review') }
}

const leftovers = (target: string) => {
    const parent = join(target, '..')

    return existsSync(parent) ? readdirSync(parent).filter((name) => name.startsWith('review')) : []
}

describe('exportFolder', () => {
    it.effect('copies files and folders, contents intact', (context) =>
        Effect.gen(function* () {
            const { vm, target } = setup(
                context,
                String.raw`mkdir -p notes/deep empty && printf "# report\n" > report.md && printf x > notes/deep/a.txt`,
            )
            const exported = yield* exportFolder(vm, { guestDirectory: '/artifacts', hostDirectory: target })

            expect(exported).toEqual({ hostDirectory: target, files: 2, bytes: 10 })
            expect(readFileSync(join(target, 'report.md'), 'utf8')).toBe('# report\n')
            expect(readFileSync(join(target, 'notes/deep/a.txt'), 'utf8')).toBe('x')
            expect(readdirSync(join(target, 'empty'))).toEqual([])
        }),
    )

    it.effect('Target already exists: rejected, existing folder untouched', (context) =>
        Effect.gen(function* () {
            const { vm, runShell, target } = setup(context, 'printf x > a.txt')
            runShell('/', `mkdir -p ${target} && printf keep > ${target}/k`)
            const error = yield* Effect.flip(exportFolder(vm, { guestDirectory: '/artifacts', hostDirectory: target }))

            expect(error).toMatchObject({ _tag: 'ExportRejected', reason: 'target-exists' })
            expect(readdirSync(target)).toEqual(['k'])
        }),
    )

    it.effect('Missing folder, or a file where a folder is expected: rejected as missing', (context) =>
        Effect.gen(function* () {
            const { vm, target } = setup(context, 'printf x > a.txt')

            for (const guestDirectory of ['/artifacts/nope', '/artifacts/a.txt']) {
                const error = yield* Effect.flip(exportFolder(vm, { guestDirectory, hostDirectory: target }))

                expect(error).toMatchObject({ _tag: 'ExportRejected', reason: 'missing' })
            }
        }),
    )

    it.effect('Symlink inside the folder: rejected, nothing written, even when it points inside', (context) =>
        Effect.gen(function* () {
            const { vm, target } = setup(context, 'printf x > a.txt && ln -s a.txt link && ln -s /etc/passwd escape')
            const error = yield* Effect.flip(exportFolder(vm, { guestDirectory: '/artifacts', hostDirectory: target }))

            expect(error).toMatchObject({ _tag: 'ExportRejected', reason: 'symlink' })
            expect(leftovers(target)).toEqual([])
        }),
    )

    it.effect('The folder itself is a symlink: rejected', (context) =>
        Effect.gen(function* () {
            const { vm, target } = setup(context, 'mkdir real && ln -s real alias')
            const error = yield* Effect.flip(
                exportFolder(vm, { guestDirectory: '/artifacts/alias', hostDirectory: target }),
            )

            expect(error).toMatchObject({ _tag: 'ExportRejected', reason: 'symlink' })
        }),
    )

    it.effect('Special file (FIFO): rejected', (context) =>
        Effect.gen(function* () {
            const { vm, target } = setup(context, 'mkfifo pipe')
            const error = yield* Effect.flip(exportFolder(vm, { guestDirectory: '/artifacts', hostDirectory: target }))

            expect(error).toMatchObject({ _tag: 'ExportRejected', reason: 'special' })
        }),
    )

    it.effect('Unsafe names: control characters and case-only clashes are rejected', (context) =>
        Effect.gen(function* () {
            const control = setup(context, String.raw`printf x > "$(printf "a\tb")"`)
            const clash = setup(context, 'printf x > Readme.md && printf y > README.md')

            for (const { vm, target } of [control, clash]) {
                const error = yield* Effect.flip(
                    exportFolder(vm, { guestDirectory: '/artifacts', hostDirectory: target }),
                )

                expect(error).toMatchObject({ _tag: 'ExportRejected', reason: 'bad-name' })
            }
        }),
    )

    it.effect('Limits: entries, file size, total size and depth are each enforced before copying', (context) =>
        Effect.gen(function* () {
            const cases = [
                { script: 'mkdir a b c', limits: { maxEntries: 2 }, reason: 'too-many-files' },
                { script: 'head -c 2048 /dev/zero > big', limits: { maxFileBytes: 1024 }, reason: 'file-too-large' },
                {
                    script: 'head -c 600 /dev/zero > a && head -c 600 /dev/zero > b',
                    limits: { maxTotalBytes: 1000 },
                    reason: 'too-large',
                },
                { script: 'mkdir -p one/two/three', limits: { maxDepth: 2 }, reason: 'too-deep' },
            ] as const

            for (const { script, limits, reason } of cases) {
                const { vm, target } = setup(context, script)
                const error = yield* Effect.flip(
                    exportFolder(vm, { guestDirectory: '/artifacts', hostDirectory: target, limits }),
                )

                expect(error).toMatchObject({ _tag: 'ExportRejected', reason })
                expect(leftovers(target)).toEqual([])
            }
        }),
    )

    it.effect('Limits can only be lowered: a larger limit than the default is ignored', (context) =>
        Effect.gen(function* () {
            const { vm, target } = setup(context, 'mkdir -p 1/2/3/4/5/6/7/8/9/10/11/12/13/14/15/16/17')
            const error = yield* Effect.flip(
                exportFolder(vm, { guestDirectory: '/artifacts', hostDirectory: target, limits: { maxDepth: 100 } }),
            )

            expect(error).toMatchObject({ _tag: 'ExportRejected', reason: 'too-deep' })
        }),
    )

    it.effect('A file that grows past the limit while being read fails and leaves nothing behind', (context) =>
        Effect.gen(function* () {
            const { vm, root, target } = setup(context, 'printf small > grows')
            const listDirectory = vm.listDirectory
            const growing = {
                ...vm,
                listDirectory: (path: string) =>
                    listDirectory(path).pipe(
                        Effect.map((entries) =>
                            entries.map((entry) => (entry.name === 'grows' ? { ...entry, size: 5 } : entry)),
                        ),
                    ),
            }
            writeFileSync(join(root, 'artifacts', 'grows'), Buffer.alloc(4096))
            const error = yield* Effect.flip(
                exportFolder(growing, {
                    guestDirectory: '/artifacts',
                    hostDirectory: target,
                    limits: { maxFileBytes: 1024 },
                }),
            )

            expect(error).toMatchObject({ _tag: 'ExportRejected', reason: 'file-too-large' })
            expect(leftovers(target)).toEqual([])
        }),
    )

    it.effect('Relative or unnormalized paths are InvalidSpec', (context) =>
        Effect.gen(function* () {
            const { vm, target } = setup(context, 'true')
            const invalidOptions = [
                { guestDirectory: 'artifacts', hostDirectory: target },
                { guestDirectory: '/artifacts/../etc', hostDirectory: target },
                { guestDirectory: '/', hostDirectory: target },
                { guestDirectory: '/artifacts', hostDirectory: 'out/review' },
            ]

            for (const options of invalidOptions) {
                const error = yield* Effect.flip(exportFolder(vm, options))

                expect(error._tag).toBe('InvalidSpec')
            }
        }),
    )
})

describe('exportFile', () => {
    it.effect('copies one regular file', (context) =>
        Effect.gen(function* () {
            const { vm, root } = setup(context, 'printf hello > one.txt')
            const hostPath = join(root, 'got', 'one.txt')

            expect(yield* exportFile(vm, { guestPath: '/artifacts/one.txt', hostPath })).toEqual({ hostPath, bytes: 5 })
            expect(readFileSync(hostPath, 'utf8')).toBe('hello')
        }),
    )

    it.effect('rejects folders, symlinks, oversize files and existing targets', (context) =>
        Effect.gen(function* () {
            const { vm, root, runShell } = setup(context, 'mkdir d && printf hello > f && ln -s f l')
            const taken = join(root, 'taken')
            runShell('/', `printf keep > ${taken}`)
            const cases = [
                { guestPath: '/artifacts/d', hostPath: join(root, 'x1'), reason: 'missing' },
                { guestPath: '/artifacts/l', hostPath: join(root, 'x2'), reason: 'symlink' },
                { guestPath: '/artifacts/f', hostPath: join(root, 'x3'), maxBytes: 2, reason: 'file-too-large' },
                { guestPath: '/artifacts/f', hostPath: taken, reason: 'target-exists' },
            ] as const

            for (const { reason, ...options } of cases) {
                const error = yield* Effect.flip(exportFile(vm, options))

                expect(error).toMatchObject({ _tag: 'ExportRejected', reason })
            }

            expect(readFileSync(taken, 'utf8')).toBe('keep')
            expect(readdirSync(root).filter((name) => name.startsWith('x'))).toEqual([])
        }),
    )
})

describe('stopGuestProcesses', () => {
    it.effect('signals every guest process, then checks the VM still answers', (context) =>
        Effect.gen(function* () {
            const { vm, stopped } = makeHostVm(context)

            yield* stopGuestProcesses(vm)

            expect(stopped).toHaveLength(1)
        }),
    )

    it.effect('fails with RuntimeFailure when the VM stops answering', (context) =>
        Effect.gen(function* () {
            const { vm } = makeHostVm(context)
            const dead = {
                ...vm,
                exec: () =>
                    Effect.succeed({
                        exitCode: 137,
                        stdout: '',
                        stderr: '',
                        stdoutTruncated: false,
                        stderrTruncated: false,
                    }),
            }
            const error = yield* Effect.flip(stopGuestProcesses(dead))

            expect(error._tag).toBe('RuntimeFailure')
        }),
    )
})
