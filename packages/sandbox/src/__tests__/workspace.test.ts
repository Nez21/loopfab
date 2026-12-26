import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'
import type { TestContext } from 'vitest'

import type { Vm } from '../sandbox.ts'
import { cloneWorkspace, commitWorkspace, exportBundle } from '../workspace.ts'

import { makeHostVm } from './host-vm.ts'

const IDENTITY = { name: 'loopfab', email: 'bot@loopfab.invalid', timestamp: 1_764_000_000 }

const seed = (context: TestContext) => {
    const host = makeHostVm(context)
    host.runShell(
        '/source',
        [
            'git init -q -b main .',
            String.raw`printf "one\n" > a.txt`,
            String.raw`printf "keep\n" > b.txt`,
            String.raw`printf "node_modules/\n" > .gitignore`,
            'git add -A && git commit -qm first',
        ].join('\n'),
    )
    const base = host.runShell('/source', 'git rev-parse HEAD')
    host.runShell('/source', String.raw`printf "two\n" > a.txt && git commit -qam second`)
    const tip = host.runShell('/source', 'git rev-parse HEAD')

    return { ...host, base, tip }
}

describe('clone', () => {
    it.effect('Clone at the base commit: detached, no remotes', (context) =>
        Effect.gen(function* () {
            const { vm, runShell, host, base } = seed(context)

            yield* cloneWorkspace(vm, base)

            expect(runShell('/work', 'git rev-parse HEAD')).toBe(base)
            expect(runShell('/work', 'git symbolic-ref -q HEAD || echo detached')).toBe('detached')
            expect(runShell('/work', 'git remote')).toBe('')
            expect(readFileSync(join(host('/work'), 'a.txt'), 'utf8')).toBe('one\n')
        }),
    )

    it.effect('Commit not in the source: WorkspaceError, and /work is not left behind', (context) =>
        Effect.gen(function* () {
            const { vm, host } = seed(context)
            const error = yield* Effect.flip(cloneWorkspace(vm, 'f'.repeat(40)))

            expect(error).toMatchObject({ _tag: 'WorkspaceError', step: 'clone', vm: 'host-test' })
            expect(error._tag === 'WorkspaceError' && error.exitCode).not.toBe(0)
            expect(existsSync(host('/work'))).toBe(false)
        }),
    )

    it.effect('Hooks never run: source hooks and hooksPath are ignored', (context) =>
        Effect.gen(function* () {
            const { vm, runShell, root, base } = seed(context)
            const marker = join(root, 'hook-ran')
            const hook = `#!/bin/sh\ntouch ${marker}\n`

            runShell('/source', 'mkdir -p .githooks && git config core.hooksPath .githooks')
            writeFileSync(join(root, 'source/.githooks/post-checkout'), hook, { mode: 0o755 })
            writeFileSync(join(root, 'source/.git/hooks/post-checkout'), hook, { mode: 0o755 })

            yield* cloneWorkspace(vm, base)

            expect(existsSync(marker)).toBe(false)
        }),
    )

    it.effect('Prepared workspace keeps ignored files', (context) =>
        Effect.gen(function* () {
            const { vm, runShell, host, base } = seed(context)
            runShell('/', 'mkdir -p work/node_modules/kleur && printf "baked" > work/node_modules/kleur/index.js')

            yield* cloneWorkspace(vm, base)

            expect(runShell('/work', 'git rev-parse HEAD')).toBe(base)
            expect(runShell('/work', 'git remote')).toBe('')
            expect(runShell('/work', 'git status --porcelain')).toBe('')
            expect(readFileSync(join(host('/work'), 'node_modules/kleur/index.js'), 'utf8')).toBe('baked')
        }),
    )

    it.effect('Prepared workspace with a tracked file: the commit wins', (context) =>
        Effect.gen(function* () {
            const { vm, runShell, host, base } = seed(context)
            runShell('/', String.raw`mkdir -p work && printf "stale\n" > work/a.txt`)
            runShell('/', String.raw`mkdir -p work/.git && printf "[remote \"origin\"]\n" > work/.git/config`)

            yield* cloneWorkspace(vm, base)

            expect(readFileSync(join(host('/work'), 'a.txt'), 'utf8')).toBe('one\n')
            expect(runShell('/work', 'git remote')).toBe('')
        }),
    )

    it.effect('rejects a short or non-hex commit id before running git', (context) =>
        Effect.gen(function* () {
            const { vm } = seed(context)
            const error = yield* Effect.flip(cloneWorkspace(vm, 'HEAD'))

            expect(error._tag).toBe('InvalidSpec')
        }),
    )
})

describe('commit', () => {
    it.effect('Agent edited files: one commit on the base with the given identity', (context) =>
        Effect.gen(function* () {
            const { vm, runShell, base } = seed(context)

            yield* cloneWorkspace(vm, base)
            runShell('/work', String.raw`printf "changed\n" > a.txt && rm b.txt && printf "new\n" > c.txt`)
            runShell('/work', 'mkdir node_modules && printf "x" > node_modules/junk')

            const result = yield* commitWorkspace(vm, base, 'loopfab: build', IDENTITY)

            if (result._tag !== 'Committed') {
                throw new Error('expected a commit')
            }

            expect(runShell('/work', `git --git-dir=../tmp/loopfab/candidate.git rev-parse ${result.commit}^`)).toBe(
                base,
            )
            expect(
                runShell(
                    '/work',
                    `git --git-dir=../tmp/loopfab/candidate.git log -1 --format='%an <%ae> %at|%cn <%ce> %ct|%s' ${result.commit}`,
                ),
            ).toBe('loopfab <bot@loopfab.invalid> 1764000000|loopfab <bot@loopfab.invalid> 1764000000|loopfab: build')
            expect(
                runShell(
                    '/work',
                    `git --git-dir=../tmp/loopfab/candidate.git ls-tree --name-only ${result.commit}`,
                ).split('\n'),
            ).toEqual(['.gitignore', 'a.txt', 'c.txt'])
        }),
    )

    it.effect('the same edits on the same base give the same commit id', (context) =>
        Effect.gen(function* () {
            const { vm, runShell, base } = seed(context)

            yield* cloneWorkspace(vm, base)
            runShell('/work', String.raw`printf "changed\n" > a.txt`)

            const first = yield* commitWorkspace(vm, base, 'm', IDENTITY)
            const second = yield* commitWorkspace(vm, base, 'm', IDENTITY)

            expect(first).toEqual(second)
        }),
    )

    it.effect('a file made executable is committed with mode 100755', (context) =>
        Effect.gen(function* () {
            const { vm, runShell, base } = seed(context)

            yield* cloneWorkspace(vm, base)
            runShell('/work', 'chmod +x a.txt')

            const result = yield* commitWorkspace(vm, base, 'm', IDENTITY)

            expect(result._tag).toBe('Committed')

            if (result._tag === 'Committed') {
                expect(
                    runShell('/work', `git --git-dir=../tmp/loopfab/candidate.git ls-tree ${result.commit} a.txt`),
                ).toMatch(/^100755 blob [0-9a-f]+\ta\.txt$/)
            }
        }),
    )

    it.effect('Nothing changed: NoChanges', (context) =>
        Effect.gen(function* () {
            const { vm, base } = seed(context)

            yield* cloneWorkspace(vm, base)

            expect(yield* commitWorkspace(vm, base, 'm', IDENTITY)).toEqual({ _tag: 'NoChanges' })
        }),
    )

    it.effect('Agent moved HEAD and staged things: the parent is still the base', (context) =>
        Effect.gen(function* () {
            const { vm, runShell, base } = seed(context)

            yield* cloneWorkspace(vm, base)
            runShell(
                '/work',
                String.raw`printf "agent\n" > a.txt && git add a.txt && git commit -qm sneaky && printf "z\n" > z.txt`,
            )
            runShell('/work', String.raw`printf "staged\n" > s.txt && git add s.txt && git rm -q --cached .gitignore`)

            const result = yield* commitWorkspace(vm, base, 'm', IDENTITY)

            if (result._tag !== 'Committed') {
                throw new Error('expected a commit')
            }

            expect(
                runShell(
                    '/work',
                    `git --git-dir=../tmp/loopfab/candidate.git rev-list --parents -n1 ${result.commit}`,
                ).split(' '),
            ).toEqual([result.commit, base])
            expect(runShell('/work', `git --git-dir=../tmp/loopfab/candidate.git show ${result.commit}:a.txt`)).toBe(
                'agent',
            )
            expect(
                runShell(
                    '/work',
                    `git --git-dir=../tmp/loopfab/candidate.git ls-tree --name-only ${result.commit}`,
                ).split('\n'),
            ).toContain('.gitignore')
        }),
    )

    it.effect('config the agent writes into /work cannot run code during commit', (context) =>
        Effect.gen(function* () {
            const { vm, runShell, root, base } = seed(context)
            const marker = join(root, 'agent-hook-ran')

            yield* cloneWorkspace(vm, base)
            writeFileSync(join(root, 'evil.sh'), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 })
            runShell('/work', `git config core.fsmonitor ${join(root, 'evil.sh')} && git config core.hooksPath ${root}`)
            runShell('/work', String.raw`printf "changed\n" > a.txt`)

            yield* commitWorkspace(vm, base, 'm', IDENTITY)

            expect(existsSync(marker)).toBe(false)
        }),
    )

    it.effect('Agent configures a filter and hides a file: neither has an effect', (context) =>
        Effect.gen(function* () {
            const { vm, runShell, root, base } = seed(context)
            const marker = join(root, 'agent-filter-ran')

            yield* cloneWorkspace(vm, base)
            runShell(
                '/work',
                [
                    `git config filter.x.clean "sh -c 'touch ${marker}; echo replaced'"`,
                    'git config filter.x.required true',
                    'git config core.fileMode false',
                    'mkdir -p .git/info',
                    'echo "* filter=x" > .git/info/attributes',
                    'echo hidden.txt > .git/info/exclude',
                    'echo "*.txt filter=x" > .gitattributes',
                    String.raw`printf "changed\n" > a.txt`,
                    'echo hidden > hidden.txt',
                    'chmod +x b.txt',
                ].join('\n'),
            )

            const result = yield* commitWorkspace(vm, base, 'm', IDENTITY)

            if (result._tag !== 'Committed') {
                throw new Error('expected a commit')
            }

            const show = (args: string) => runShell('/tmp/loopfab', `git --git-dir=candidate.git ${args}`)
            expect(existsSync(marker)).toBe(false)
            expect(show(`show ${result.commit}:a.txt`)).toBe('changed')
            expect(show(`show ${result.commit}:hidden.txt`)).toBe('hidden')
            expect(show(`ls-tree ${result.commit} b.txt`)).toMatch(/^100755 /)
        }),
    )

    it.effect.each([
        ['deleted', 'rm -rf .git'],
        ['replaced by a file', 'rm -rf .git && echo x > .git'],
        ['without objects', 'rm -rf .git/objects'],
    ])('Agent leaves .git %s: the edit still leaves in a bundle', ([, script], context) =>
        Effect.gen(function* () {
            const { vm, runShell, root, base } = seed(context)

            yield* cloneWorkspace(vm, base)
            runShell('/work', `${script}\necho edited > a.txt`)

            const result = yield* commitWorkspace(vm, base, 'm', IDENTITY)

            if (result._tag !== 'Committed') {
                throw new Error('expected a commit')
            }

            const hostPath = join(root, 'candidate.bundle')
            yield* exportBundle(vm, { base, commit: result.commit, ref: 'refs/loopfab/candidate', hostPath })
            runShell('/source', `git fetch -q ${hostPath} refs/loopfab/candidate`)
            expect(runShell('/source', 'git log -1 --format=%P FETCH_HEAD')).toBe(base)
            expect(runShell('/source', 'git show FETCH_HEAD:a.txt')).toBe('edited')
        }),
    )

    it.effect('commits again after more edits, still on the base', (context) =>
        Effect.gen(function* () {
            const { vm, runShell, root, base } = seed(context)

            yield* cloneWorkspace(vm, base)
            runShell('/work', 'echo first > a.txt')
            const first = yield* commitWorkspace(vm, base, 'm', IDENTITY)
            runShell('/work', 'echo second > a.txt')
            const second = yield* commitWorkspace(vm, base, 'm', IDENTITY)

            if (first._tag !== 'Committed' || second._tag !== 'Committed') {
                throw new Error('expected two commits')
            }

            const hostPath = join(root, 'second.bundle')
            yield* exportBundle(vm, { base, commit: second.commit, ref: 'refs/loopfab/candidate', hostPath })
            runShell('/source', `git fetch -q ${hostPath} refs/loopfab/candidate`)
            expect(second.commit).not.toBe(first.commit)
            expect(runShell('/source', 'git log -1 --format=%P FETCH_HEAD')).toBe(base)
        }),
    )

    it.effect('works in a SHA-256 repository', (context) =>
        Effect.gen(function* () {
            const { vm, runShell, root } = makeHostVm(context)
            runShell(
                '/source',
                'git init -q --object-format=sha256 . && echo a > a.txt && git add -A && git commit -qm a',
            )
            const base = runShell('/source', 'git rev-parse HEAD')

            yield* cloneWorkspace(vm, base)
            runShell('/work', 'echo b > a.txt')
            const result = yield* commitWorkspace(vm, base, 'm', IDENTITY)

            if (result._tag !== 'Committed') {
                throw new Error('expected a commit')
            }

            expect(result.commit).toHaveLength(64)
            const hostPath = join(root, 'sha256.bundle')
            yield* exportBundle(vm, { base, commit: result.commit, ref: 'refs/loopfab/candidate', hostPath })
            expect(runShell('/source', `git bundle list-heads ${hostPath}`)).toContain(result.commit)
        }),
    )

    it.effect('every command that commits or exports has a time limit', (context) =>
        Effect.gen(function* () {
            const { vm, runShell, root, base } = seed(context)
            const limits: (number | undefined)[] = []
            yield* cloneWorkspace(vm, base)
            runShell('/work', 'echo x > a.txt')
            const recorded: Vm = {
                ...vm,
                exec: (command) => {
                    limits.push(command.timeoutMs)

                    return vm.exec(command)
                },
            }

            const result = yield* commitWorkspace(recorded, base, 'm', IDENTITY)

            if (result._tag !== 'Committed') {
                throw new Error('expected a commit')
            }

            yield* exportBundle(recorded, {
                base,
                commit: result.commit,
                ref: 'refs/loopfab/candidate',
                hostPath: join(root, 'limited.bundle'),
            })
            expect(limits.length).toBeGreaterThan(5)
            expect(new Set(limits)).toEqual(new Set([600_000]))
        }),
    )

    it.effect('Git fails during commit: WorkspaceError with step, exit code and stderr', (context) =>
        Effect.gen(function* () {
            const { vm, base } = seed(context)

            yield* cloneWorkspace(vm, base)

            const error = yield* Effect.flip(commitWorkspace(vm, 'e'.repeat(40), 'm', IDENTITY))

            if (error._tag !== 'WorkspaceError') {
                throw new Error(`expected WorkspaceError, got ${error._tag}`)
            }

            expect(error.step).toBe('commit')
            expect(error.exitCode).toBeGreaterThan(0)
            expect(error.stderr).not.toBe('')
        }),
    )
})

const committed = (context: TestContext) =>
    Effect.gen(function* () {
        const seeded = seed(context)

        yield* cloneWorkspace(seeded.vm, seeded.base)
        seeded.runShell('/work', String.raw`printf "changed\n" > a.txt`)

        const result = yield* commitWorkspace(seeded.vm, seeded.base, 'm', IDENTITY)

        if (result._tag !== 'Committed') {
            throw new Error('expected a commit')
        }

        return { ...seeded, commit: result.commit }
    })

describe('export', () => {
    it.effect('Bundle written: one ref, prerequisite base, verifiable against the source', (context) =>
        Effect.gen(function* () {
            const { vm, runShell, root, base, commit } = yield* committed(context)
            const hostPath = join(root, 'run', 'candidate.bundle')
            const exported = yield* exportBundle(vm, { base, commit, ref: 'refs/loopfab/candidate', hostPath })

            expect(exported).toMatchObject({ hostPath, commit, ref: 'refs/loopfab/candidate' })
            expect(exported.bytes).toBeGreaterThan(0)
            expect(runShell('/source', `git bundle list-heads ${hostPath}`)).toBe(`${commit} refs/loopfab/candidate`)
            expect(runShell('/source', `git bundle verify ${hostPath} 2>&1`)).toContain(base)
        }),
    )

    it.effect('Host path already exists: ExportRejected, existing file unchanged', (context) =>
        Effect.gen(function* () {
            const { vm, runShell, root, base, commit } = yield* committed(context)
            const hostPath = join(root, 'taken.bundle')
            writeFileSync(hostPath, 'keep')
            const error = yield* Effect.flip(
                exportBundle(vm, { base, commit, ref: 'refs/loopfab/candidate', hostPath }),
            )

            expect(error).toMatchObject({ _tag: 'ExportRejected', reason: 'target-exists' })
            expect(runShell('/', `cat ${hostPath}`)).toBe('keep')
        }),
    )

    it.effect('rejects unsafe ref names and relative host paths', (context) =>
        Effect.gen(function* () {
            const { vm, base, commit } = yield* committed(context)
            const bad = [
                { ref: 'HEAD', hostPath: '/tmp/x.bundle' },
                { ref: 'refs/a/../b', hostPath: '/tmp/x.bundle' },
                { ref: 'refs/loopfab/candidate', hostPath: 'relative.bundle' },
            ]

            for (const names of bad) {
                const error = yield* Effect.flip(exportBundle(vm, { base, commit, ...names }))

                expect(error._tag).toBe('InvalidSpec')
            }
        }),
    )
})
