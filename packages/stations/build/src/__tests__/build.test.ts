import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { AgentError, Quota, RunState } from '@loopfab/contracts'
import { makeAgentFake, makeRunStateFake } from '@loopfab/contracts/testing'
import { CommandTimeout, Sandbox } from '@loopfab/sandbox'
import type { Command } from '@loopfab/sandbox'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import type { FakeEvent } from '@loopfab/sandbox/testing'
import { Cause, Deferred, Effect, Fiber, Layer, Option, Redacted } from 'effect'
import type { TestContext } from 'vitest'

import { loadRun, runBuild } from '../index.ts'
import type { BuildInput, RecordedRun } from '../index.ts'
import { DISPUTES, MAX_DISPUTES_BYTES } from '../intake.ts'

import { FETCH_COMMAND, fixture, sandboxFixture, withDependencies } from './fixture.ts'
import type { GitFixture } from './fixture.ts'

const passed = { exitCode: 0, stdout: 'checked\n', stderr: '', stdoutTruncated: false, stderrTruncated: false }

const writeCommit = (repository: GitFixture, path: string, contents: string) => {
    mkdirSync(dirname(join(repository.repository, path)), { recursive: true })
    writeFileSync(join(repository.repository, path), contents)
    repository.git('add', '-f', '--', path)
    repository.git('commit', '-m', 'guest change')
}

const protecting = (input: BuildInput, globs: readonly string[], dependencyKey: readonly string[] = []) => ({
    ...input,
    paths: { protected: globs, dependencyKey },
})

describe('build capture', () => {
    it.effect.each([
        { failure: new Quota(), expected: { _tag: 'quota' } },
        {
            failure: new AgentError({ reason: 'turn-failed', exitCode: 1 }),
            expected: { _tag: 'agent-error', reason: 'turn-failed', exitCode: 1 },
        },
        { failure: new AgentError({ reason: 'timeout' }), expected: { _tag: 'agent-error', reason: 'timeout' } },
    ])('returns $expected._tag without checking or touching dirty host files', ({ failure, expected }, context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            writeFileSync(join(repository.repository, 'base.txt'), 'dirty host\n')
            writeFileSync(join(repository.repository, 'private.txt'), 'host only\n')
            const vm = sandboxFixture(repository.base)
            let source = ''
            const result = yield* runBuild({
                ...repository.input,
                bindAgent: (guest) =>
                    makeAgentFake((prompt) =>
                        Effect.sync(() => {
                            source = guest.mounts[0]?.host ?? ''
                            expect(repository.git('--git-dir', source, 'show', 'HEAD:base.txt')).toBe('committed base')
                            expect(repository.git('--git-dir', source, 'ls-tree', '--name-only', 'HEAD')).toBe(
                                'base.txt',
                            )
                            expect(prompt).toBe(repository.input.workItem.body)
                        }).pipe(Effect.andThen(Effect.fail(failure))),
                    ),
            }).pipe(Effect.provide(vm.layer))

            expect(result).toEqual({ ...expected, id: 'fixture', base: repository.base, checks: [], candidates: [] })
            expect(vm.events.filter((event) => event._tag === 'Created')).toHaveLength(1)
            expect(vm.events.at(-1)?._tag).toBe('Released')
            expect(existsSync(source)).toBe(false)
            expect(repository.git('branch', '--list', 'loopfab/build/*')).toBe('')
            expect(readFileSync(join(repository.repository, 'base.txt'), 'utf8')).toBe('dirty host\n')
        }),
    )

    it.effect('reports the exit code and error output of a failing host Git step', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            const vm = sandboxFixture(repository.base)
            const failure = yield* Effect.flip(
                runBuild({ ...repository.input, base: '0'.repeat(repository.base.length) }).pipe(
                    Effect.provide(vm.layer),
                ),
            )

            expect(failure).toMatchObject({ _tag: 'StageFailure', phase: 'input', operation: 'resolve-base' })
            expect(failure.exitCode).toBe(128)
            expect(failure.detail).toMatch(/^fatal: /m)
            expect(vm.events).toHaveLength(0)
        }),
    )

    it.effect('stops after an unchanged agent checkout', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            const vm = sandboxFixture(repository.base)
            const outcome = yield* runBuild(repository.input).pipe(Effect.provide(vm.layer))

            expect(outcome).toMatchObject({ _tag: 'no-changes', base: repository.base, id: 'fixture' })
            expect(vm.events.filter((event) => event._tag === 'Created')).toHaveLength(1)
            expect(repository.git('branch', '--list', 'loopfab/build/*')).toBe('')
        }),
    )

    it.effect('interrupts the agent and removes the VM and scratch source', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            const vm = sandboxFixture(repository.base)
            const started = yield* Deferred.make<string>()
            const fiber = yield* runBuild({
                ...repository.input,
                bindAgent: (guest) =>
                    makeAgentFake(() =>
                        Deferred.succeed(started, guest.mounts[0]?.host ?? '').pipe(Effect.andThen(Effect.never)),
                    ),
            }).pipe(Effect.provide(vm.layer), Effect.forkChild)
            const source = yield* Deferred.await(started)
            yield* Fiber.interrupt(fiber)
            const exit = yield* Fiber.await(fiber)

            expect(exit._tag === 'Failure' && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
            expect(vm.events.at(-1)?._tag).toBe('Released')
            expect(existsSync(source)).toBe(false)
            expect(repository.git('branch', '--list', 'loopfab/build/*')).toBe('')
        }),
    )
})

describe('candidate intake', () => {
    it.effect.each(['malformed', 'unexpected-ref', 'wrong-parent', 'gitlink'])(
        'rejects %s before creating the check VM',
        (problem, context) =>
            Effect.gen(function* () {
                const repository = fixture(context)
                writeCommit(repository, 'candidate.txt', 'candidate\n')

                if (problem === 'wrong-parent') {
                    writeCommit(repository, 'extra.txt', 'second commit\n')
                } else if (problem === 'gitlink') {
                    repository.git('update-index', '--add', '--cacheinfo', `160000,${repository.base},submodule`)
                    repository.git('commit', '--amend', '--no-edit')
                }

                const bundle =
                    problem === 'unexpected-ref' ? repository.bundle('refs/heads/other') : repository.bundle()
                const vm = sandboxFixture(
                    repository.base,
                    problem === 'malformed' ? { ...bundle, bytes: Buffer.from('not a bundle') } : bundle,
                )
                const outcome = yield* runBuild(repository.input).pipe(Effect.provide(vm.layer))

                expect(outcome._tag).toBe('invalid-candidate')
                expect(vm.events.filter((event) => event._tag === 'Created')).toHaveLength(1)
                expect(repository.git('branch', '--list', 'loopfab/build/*')).toBe('')
            }),
    )

    it.effect.each(['add', 'delete', 'modify', 'rename'])(
        'rejects a protected input %s before checking',
        (change, context) =>
            Effect.gen(function* () {
                const path = 'package.json'
                const repository = fixture(context, change === 'add' ? {} : { [path]: '{}\n' })

                if (change === 'delete') {
                    repository.git('rm', path)
                    repository.git('commit', '-m', 'remove protected file')
                } else if (change === 'rename') {
                    repository.git('mv', path, 'renamed.json')
                    repository.git('commit', '-m', 'rename protected file')
                } else {
                    writeCommit(repository, path, '{"scripts": {}}\n')
                }

                const vm = sandboxFixture(repository.base, repository.bundle())
                const outcome = yield* runBuild(protecting(repository.input, ['**/package.json'])).pipe(
                    Effect.provide(vm.layer),
                )

                expect(outcome).toMatchObject({ _tag: 'gate-changed', path })
                expect(vm.events.filter((event) => event._tag === 'Created')).toHaveLength(1)
            }),
    )

    it.effect.each([
        ['add', 'pnpm-workspace.yaml'],
        ['modify', 'pnpm-workspace.yaml'],
        ['add', '.npmrc'],
        ['modify', '.npmrc'],
        ['add', 'nx.json'],
        ['modify', 'nx.json'],
    ])('rejects a configured protected path %s of %s before checking', ([change, path], context) =>
        Effect.gen(function* () {
            const repository = fixture(context, change === 'add' ? {} : { [path]: 'base\n' })
            writeCommit(repository, path, 'candidate\n')
            const vm = sandboxFixture(repository.base, repository.bundle())
            const globs = ['pnpm-workspace.yaml', '.npmrc', 'nx.json']
            const outcome = yield* runBuild(protecting(repository.input, globs)).pipe(Effect.provide(vm.layer))

            expect(outcome).toMatchObject({ _tag: 'gate-changed', path })
            expect(vm.events.filter((event) => event._tag === 'Created')).toHaveLength(1)
        }),
    )

    it.effect('checks a manifest change when no path is protected', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context, { 'package.json': '{}\n' })
            writeCommit(repository, 'package.json', '{"scripts": {}}\n')
            const vm = sandboxFixture(repository.base, repository.bundle())
            const outcome = yield* runBuild(repository.input).pipe(Effect.provide(vm.layer))

            expect(outcome).toMatchObject({ _tag: 'published', dependencyFiles: [] })
            expect(vm.events.filter((event) => event._tag === 'Created')).toHaveLength(2)
        }),
    )

    it.effect('rejects a denied dependency key change before checking', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context, { 'Cargo.lock': 'version = 3\n' })
            writeCommit(repository, 'Cargo.lock', 'version = 4\n')
            const vm = sandboxFixture(repository.base, repository.bundle())
            const outcome = yield* runBuild(protecting(repository.input, ['Cargo.lock'])).pipe(Effect.provide(vm.layer))

            expect(outcome).toMatchObject({ _tag: 'gate-changed', path: 'Cargo.lock' })
            expect(vm.events.filter((event) => event._tag === 'Created')).toHaveLength(1)
        }),
    )

    it.effect.each([
        ['add', '.loopfab/config.yaml'],
        ['modify', '.loopfab/config.yaml'],
        ['add', '.loopfab/workflows/fix.yaml'],
        ['add', '.loopfab'],
    ])('rejects a loopfab configuration %s of %s before checking', ([change, path], context) =>
        Effect.gen(function* () {
            const repository = fixture(context, change === 'add' ? {} : { [path]: 'version: 1\n' })
            writeCommit(repository, path, 'version: 2\n')
            const vm = sandboxFixture(repository.base, repository.bundle())
            const outcome = yield* runBuild(repository.input).pipe(Effect.provide(vm.layer))

            expect(outcome).toMatchObject({ _tag: 'gate-changed', path })
            expect(vm.events.filter((event) => event._tag === 'Created')).toHaveLength(1)
        }),
    )

    it.effect('rejects deleting the loopfab configuration before checking', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context, { '.loopfab/config.yaml': 'version: 1\n' })
            repository.git('rm', '.loopfab/config.yaml')
            repository.git('commit', '-m', 'remove config')
            const vm = sandboxFixture(repository.base, repository.bundle())
            const outcome = yield* runBuild(repository.input).pipe(Effect.provide(vm.layer))

            expect(outcome).toMatchObject({ _tag: 'gate-changed', path: '.loopfab/config.yaml' })
        }),
    )

    const skillFolders = ['.agents', '.agents/skills/', '.codex', '.codex/skills/']

    it.effect.each([
        ['add', '.agents/skills/approve/SKILL.md'],
        ['add', '.agents/skills/.x/SKILL.md'],
        ['modify', '.codex/skills/approve/SKILL.md'],
        ['delete', '.agents/skills/approve/SKILL.md'],
        ['link', '.agents'],
        ['link', '.codex/skills'],
    ])('rejects a protected folder %s of %s before checking', ([change, path], context) =>
        Effect.gen(function* () {
            const isInBase = change === 'modify' || change === 'delete'
            const repository = fixture(context, isInBase ? { [path]: 'old\n' } : {})

            if (change === 'delete') {
                repository.git('rm', path)
                repository.git('commit', '-m', 'remove skill')
            } else if (change === 'link') {
                mkdirSync(dirname(join(repository.repository, path)), { recursive: true })
                symlinkSync('tools', join(repository.repository, path))
                repository.git('add', '-f', '--', path)
                repository.git('commit', '-m', 'link skills')
            } else {
                writeCommit(repository, path, 'new\n')
            }

            const vm = sandboxFixture(repository.base, repository.bundle())
            const outcome = yield* runBuild(protecting(repository.input, skillFolders)).pipe(Effect.provide(vm.layer))

            expect(outcome).toMatchObject({ _tag: 'gate-changed', path })
            expect(vm.events.filter((event) => event._tag === 'Created')).toHaveLength(1)
        }),
    )

    it.effect.each(['.codex/notes.md', '.agents/skills-notes.md', 'packages/app/.agents/skills/testing/SKILL.md'])(
        'publishes a candidate that adds %s outside the protected folders',
        (path, context) =>
            Effect.gen(function* () {
                const repository = fixture(context)
                writeCommit(repository, path, 'notes\n')
                const vm = sandboxFixture(repository.base, repository.bundle(), () => Effect.succeed(passed))
                const outcome = yield* runBuild(protecting(repository.input, skillFolders)).pipe(
                    Effect.provide(vm.layer),
                )

                expect(outcome._tag).toBe('published')
            }),
    )

    it.effect.each([
        ['modify', 'src/__tests__/sum.ts'],
        ['modify', 'test/sum.js'],
        ['modify', 'tests/fixtures/data.json'],
        ['modify', 'src/sum.test.ts'],
        ['modify', 'src/sum.spec.js'],
        ['modify', 'pkg/sum_test.go'],
        ['modify', 'test_sum.py'],
        ['delete', 'src/sum.test.ts'],
        ['rename', 'src/sum.test.ts'],
    ])('publishes a %s of the existing test %s and reports it', ([change, path], context) =>
        Effect.gen(function* () {
            const repository = fixture(context, { [path]: 'assert(true)\n' })

            if (change === 'delete') {
                repository.git('rm', path)
                repository.git('commit', '-m', 'remove test')
            } else if (change === 'rename') {
                repository.git('mv', path, 'src/renamed.ts')
                repository.git('commit', '-m', 'rename test')
            } else {
                writeCommit(repository, path, 'assert(false)\n')
            }

            const vm = sandboxFixture(repository.base, repository.bundle(), () => Effect.succeed(passed))
            const outcome = yield* runBuild(repository.input).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe('published')
            expect(outcome.candidates.map((candidate) => candidate.changedTests)).toEqual([[path]])
        }),
    )

    it.effect.each(['src/__tests__/new.test.ts', 'test/new.js', 'src/testing.ts', 'src/contest.ts'])(
        'publishes a candidate that adds %s',
        (path, context) =>
            Effect.gen(function* () {
                const repository = fixture(context, { 'src/sum.test.ts': 'assert(true)\n' })
                writeCommit(repository, path, 'assert(true)\n')
                const vm = sandboxFixture(repository.base, repository.bundle(), () => Effect.succeed(passed))
                const outcome = yield* runBuild(repository.input).pipe(Effect.provide(vm.layer))

                expect(outcome._tag).toBe('published')
                expect(outcome.candidates.map((candidate) => candidate.changedTests)).toEqual([[]])
            }),
    )

    const CHANGE = 'openspec/changes/add-farewell'
    const fixedChange = Option.some({ directory: CHANGE, editable: ['tasks.md'] })
    const changeFiles = { [`${CHANGE}/proposal.md`]: 'why\n', [`${CHANGE}/tasks.md`]: '- [ ] 1.1 do\n' }

    it.effect.each([
        ['modify', `${CHANGE}/proposal.md`],
        ['delete', `${CHANGE}/proposal.md`],
        ['add', `${CHANGE}/specs/extra/spec.md`],
        ['add', `${CHANGE}/specs/tasks.md`],
    ])('rejects a %s of %s inside the fixed directory', ([change, path], context) =>
        Effect.gen(function* () {
            const repository = fixture(context, changeFiles)

            if (change === 'delete') {
                repository.git('rm', path)
                repository.git('commit', '-m', 'remove spec file')
            } else {
                writeCommit(repository, path, 'rewritten\n')
            }

            const vm = sandboxFixture(repository.base, repository.bundle())
            const outcome = yield* runBuild({ ...repository.input, fixed: fixedChange }).pipe(Effect.provide(vm.layer))

            expect(outcome).toMatchObject({ _tag: 'gate-changed', path })
            expect(vm.events.filter((event) => event._tag === 'Created')).toHaveLength(1)
        }),
    )

    it.effect('publishes a candidate that ticks the editable tasks file', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context, changeFiles)
            writeFileSync(join(repository.repository, `${CHANGE}/tasks.md`), '- [x] 1.1 do\n')
            repository.git('add', '--', `${CHANGE}/tasks.md`)
            writeCommit(repository, 'src/farewell.ts', 'export const bye = 1\n')
            const vm = sandboxFixture(repository.base, repository.bundle(), () => Effect.succeed(passed))
            const outcome = yield* runBuild({ ...repository.input, fixed: fixedChange }).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe('published')
            expect(repository.git('diff', '--name-only', repository.base, 'loopfab/build/fixture')).toBe(
                `${CHANGE}/tasks.md\nsrc/farewell.ts`,
            )
        }),
    )

    it.effect.each([
        { directory: '/abs', editable: ['tasks.md'] },
        { directory: 'a/../b', editable: ['tasks.md'] },
        { directory: 'a/', editable: ['tasks.md'] },
        { directory: '.', editable: [] },
        { directory: 'a', editable: ['b/tasks.md'] },
        { directory: 'a', editable: ['..'] },
    ])('rejects the fixed directory %j', (fixed, context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            writeCommit(repository, 'candidate.txt', 'candidate\n')
            const vm = sandboxFixture(repository.base, repository.bundle())
            const error = yield* Effect.flip(
                runBuild({ ...repository.input, fixed: Option.some(fixed) }).pipe(Effect.provide(vm.layer)),
            )

            expect(error).toMatchObject({ phase: 'input', operation: 'validate-fixed' })
            expect(vm.events).toEqual([])
        }),
    )

    it.effect('returns no changes when base ignores remove the only addition', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context, { '.gitignore': '/ignored.txt\n' })
            writeCommit(repository, 'ignored.txt', 'ignored addition\n')
            const vm = sandboxFixture(repository.base, repository.bundle())
            const outcome = yield* runBuild(repository.input).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe('no-changes')
            expect(vm.events.filter((event) => event._tag === 'Created')).toHaveLength(1)
        }),
    )
})

describe('check and publication', () => {
    it.effect('publishes the checked tree and preserves the caller worktree, index, and refs', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context, { '.gitignore': '/ignored.txt\n' })
            writeFileSync(join(repository.repository, '.gitignore'), '/keep.txt\n')
            writeFileSync(join(repository.repository, 'ignored.txt'), 'ignored by base\n')
            writeFileSync(join(repository.repository, 'keep.txt'), 'kept candidate\n')
            repository.git('add', '-f', '.')
            repository.git('commit', '-m', 'guest change')
            const bundle = repository.bundle()
            repository.git('branch', 'unrelated')
            mkdirSync(join(repository.repository, '.git/info'), { recursive: true })
            writeFileSync(join(repository.repository, '.git/info/exclude'), '/keep.txt\n')
            writeFileSync(join(repository.repository, 'base.txt'), 'staged\n')
            repository.git('add', 'base.txt')
            writeFileSync(join(repository.repository, 'base.txt'), 'unstaged\n')
            const index = readFileSync(join(repository.repository, '.git/index'))
            const vm = sandboxFixture(repository.base, bundle, () =>
                Effect.sync(() => {
                    const check = vm.events.find(
                        (event) => event._tag === 'Created' && event.spec.label === 'build-check',
                    )

                    if (check?._tag !== 'Created') {
                        throw new Error('missing check VM')
                    }

                    expect(check.spec.allow).toEqual([])
                    expect(check.spec.env).toEqual({})
                    expect(check.spec.secret).toBeUndefined()
                    expect(check.spec.mounts).toHaveLength(1)
                    const source = check.spec.mounts[0]?.host ?? ''
                    expect(repository.git('--git-dir', source, 'ls-tree', '-r', '--name-only', 'HEAD')).toBe(
                        '.gitignore\nbase.txt\nkeep.txt',
                    )

                    return passed
                }),
            )
            const outcome = yield* runBuild({
                ...repository.input,
                agentVm: {
                    ...repository.input.agentVm,
                    env: { AGENT_ONLY: 'agent' },
                    allow: [{ host: 'gateway.example.test', port: 443 }],
                    secret: {
                        host: 'gateway.example.test',
                        env: 'AGENT_KEY',
                        value: Redacted.make('fixture-secret'),
                        headers: ['authorization'],
                    },
                },
            }).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe('published')

            if (outcome._tag !== 'published') {
                return
            }

            expect(outcome.branch).toBe('loopfab/build/fixture')
            expect(repository.git('rev-parse', outcome.branch)).toBe(outcome.commit)
            expect(repository.git('show', '-s', '--format=%P%n%an%n%ae%n%at%n%s', outcome.commit)).toBe(
                `${repository.base}\nLoopfab\nloopfab@example.test\n1800000000\nHost publication`,
            )
            expect(repository.git('ls-tree', '-r', '--name-only', outcome.commit)).toBe(
                '.gitignore\nbase.txt\nkeep.txt',
            )
            expect(repository.git('show', `${outcome.commit}:base.txt`)).toBe('committed base')
            expect(repository.git('show', `${outcome.commit}:keep.txt`)).toBe('kept candidate')
            expect(repository.git('rev-parse', 'main', 'unrelated')).toBe(`${repository.base}\n${repository.base}`)
            expect(readFileSync(join(repository.repository, '.git/index'))).toEqual(index)
            expect(readFileSync(join(repository.repository, 'base.txt'), 'utf8')).toBe('unstaged\n')
            const lifecycle = vm.events.filter((event) => event._tag !== 'Exec')
            expect(lifecycle.map((event) => event._tag)).toEqual(['Created', 'Created', 'Released', 'Released'])

            for (const event of lifecycle) {
                if (event._tag === 'Created') {
                    expect(existsSync(event.spec.mounts[0]?.host ?? '')).toBe(false)
                }
            }
        }),
    )

    it.effect.each([
        { $name: 'the requested size', resources: { cpus: 4, memoryMib: 8192 }, size: { cpus: 4, memoryMib: 8192 } },
        { $name: 'the default size', resources: {}, size: { cpus: undefined, memoryMib: undefined } },
    ])('creates the check VM with $$name', ({ resources, size }, context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            writeCommit(repository, 'candidate.txt', 'candidate\n')
            const vm = sandboxFixture(repository.base, repository.bundle(), () => Effect.succeed(passed))
            yield* runBuild({ ...repository.input, check: { ...repository.input.check, resources } }).pipe(
                Effect.provide(vm.layer),
            )
            const created = vm.events.flatMap((event) => (event._tag === 'Created' ? [event.spec] : []))

            expect(created.map(({ label, cpus, memoryMib }) => ({ label, cpus, memoryMib }))).toEqual([
                { label: 'build-agent', cpus: undefined, memoryMib: undefined },
                { label: 'build-check', ...size },
            ])
        }),
    )

    it.effect.each(['failure', 'timeout', 'conflict'])('reports %s and leaves the ref unchanged', (kind, context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            writeCommit(repository, 'candidate.txt', 'candidate\n')
            const vm = sandboxFixture(repository.base, repository.bundle(), (command) =>
                Effect.gen(function* () {
                    if (kind === 'conflict') {
                        repository.git('branch', 'loopfab/build/fixture', repository.base)

                        return passed
                    }

                    if (kind === 'timeout') {
                        return yield* new CommandTimeout({
                            vm: 'check',
                            command: 'check',
                            timeoutMs: command.timeoutMs ?? 0,
                            stdout: 'partial',
                            stderr: '',
                        })
                    }

                    return { ...passed, exitCode: 1 }
                }),
            )
            const outcome = yield* runBuild(repository.input).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe(kind === 'conflict' ? 'branch-conflict' : 'check-failed')
            expect(outcome).toMatchObject({ check: { _tag: kind === 'timeout' ? 'timed-out' : 'exited' } })
            expect(repository.git('branch', '--list', 'loopfab/build/*')).toBe(
                kind === 'conflict' ? 'loopfab/build/fixture' : '',
            )

            if (kind === 'conflict') {
                expect(repository.git('rev-parse', 'loopfab/build/fixture')).toBe(repository.base)
            }
        }),
    )

    it.effect('moves the build branch from the base for a revision', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            repository.git('branch', 'loopfab/build/fixture', repository.base)
            writeCommit(repository, 'candidate.txt', 'candidate\n')
            const vm = sandboxFixture(repository.base, repository.bundle(), () => Effect.succeed(passed))
            const outcome = yield* runBuild({
                ...repository.input,
                replaces: Option.some(repository.base),
            }).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe('published')
            expect(repository.git('rev-parse', 'loopfab/build/fixture^')).toBe(repository.base)
        }),
    )

    it.effect('ends a revision as branch-conflict when the branch moved', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            repository.git('branch', 'loopfab/build/fixture', repository.base)
            writeCommit(repository, 'candidate.txt', 'candidate\n')
            const moved = repository.git('commit-tree', repository.base + '^{tree}', '-m', 'moved')
            const vm = sandboxFixture(repository.base, repository.bundle(), () =>
                Effect.sync(() => {
                    repository.git('update-ref', 'refs/heads/loopfab/build/fixture', moved)

                    return passed
                }),
            )
            const outcome = yield* runBuild({
                ...repository.input,
                replaces: Option.some(repository.base),
            }).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe('branch-conflict')
            expect(repository.git('rev-parse', 'loopfab/build/fixture')).toBe(moved)
        }),
    )

    it.effect('replaces an earlier build that is not the base', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            const earlier = repository.git('commit-tree', repository.base + '^{tree}', '-m', 'earlier build')
            repository.git('branch', 'loopfab/build/fixture', earlier)
            writeCommit(repository, 'candidate.txt', 'candidate\n')
            const vm = sandboxFixture(repository.base, repository.bundle(), () => Effect.succeed(passed))
            const outcome = yield* runBuild({ ...repository.input, replaces: Option.some(earlier) }).pipe(
                Effect.provide(vm.layer),
            )

            expect(outcome._tag).toBe('published')
            expect(repository.git('rev-parse', 'loopfab/build/fixture^@')).toBe(repository.base)
            expect(repository.git('show', 'loopfab/build/fixture:candidate.txt')).toBe('candidate')
        }),
    )

    it.effect('ends branch-conflict when the build to replace has no branch any more', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            writeCommit(repository, 'candidate.txt', 'candidate\n')
            const vm = sandboxFixture(repository.base, repository.bundle(), () => Effect.succeed(passed))
            const outcome = yield* runBuild({
                ...repository.input,
                replaces: Option.some(repository.base),
            }).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe('branch-conflict')
            expect(repository.git('branch', '--list', 'loopfab/build/*')).toBe('')
        }),
    )

    it.effect('interrupts an active check and does not publish', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            writeCommit(repository, 'candidate.txt', 'candidate\n')
            const started = yield* Deferred.make<boolean>()
            const vm = sandboxFixture(repository.base, repository.bundle(), () =>
                Deferred.succeed(started, true).pipe(Effect.andThen(Effect.never)),
            )
            const fiber = yield* runBuild(repository.input).pipe(Effect.provide(vm.layer), Effect.forkChild)
            yield* Deferred.await(started)
            yield* Fiber.interrupt(fiber)
            const exit = yield* Fiber.await(fiber)

            expect(exit._tag === 'Failure' && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
            expect(vm.events.at(-1)?._tag).toBe('Released')
            expect(repository.git('branch', '--list', 'loopfab/build/*')).toBe('')
        }),
    )
})

const agentRuns = (repository: GitFixture, quotaOn?: number) => {
    const prompts: string[] = []
    const input = {
        ...repository.input,
        bindAgent: () =>
            makeAgentFake((prompt) =>
                Effect.suspend(() => {
                    prompts.push(prompt)

                    return prompts.length === quotaOn ? Effect.fail(new Quota()) : Effect.void
                }),
            ),
    }

    return { prompts, input }
}

describe('changed dependency files', () => {
    const key = ['pnpm-lock.yaml', '**/package.json']

    it.effect('lists changed key files on a published outcome and in the run record', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context, { 'pnpm-lock.yaml': 'base\n', 'apps/cli/package.json': '{}\n' })
            writeFileSync(join(repository.repository, 'pnpm-lock.yaml'), 'candidate\n')
            writeFileSync(join(repository.repository, 'apps/cli/package.json'), '{"dependencies": {}}\n')
            writeFileSync(join(repository.repository, 'code.ts'), 'export {}\n')
            repository.git('add', '.')
            repository.git('commit', '-m', 'add a library')
            const vm = sandboxFixture(repository.base, repository.bundle())
            const outcome = yield* runBuild(protecting(repository.input, [], key)).pipe(Effect.provide(vm.sandbox))

            expect(outcome).toMatchObject({
                _tag: 'published',
                dependencyFiles: ['apps/cli/package.json', 'pnpm-lock.yaml'],
            })
            const recorded = Option.getOrThrow(yield* loadRun('fixture'))
            expect(Option.getOrThrow(recorded.outcome)).toMatchObject({
                _tag: 'published',
                dependencyFiles: ['apps/cli/package.json', 'pnpm-lock.yaml'],
            })
            expect(recorded.candidates.map((candidate) => candidate.dependencyFiles)).toEqual([
                ['apps/cli/package.json', 'pnpm-lock.yaml'],
            ])
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('lists no files when no key file changed', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context, { 'pnpm-lock.yaml': 'base\n' })
            writeCommit(repository, 'code.ts', 'export {}\n')
            const vm = sandboxFixture(repository.base, repository.bundle())
            const outcome = yield* runBuild(protecting(repository.input, [], key)).pipe(Effect.provide(vm.layer))

            expect(outcome).toMatchObject({ _tag: 'published', dependencyFiles: [] })
        }),
    )
})

const PACKAGE = 'node_modules/a/package.json'

const withIgnoredPackage = (context: TestContext, files: Readonly<Record<string, string>> = {}) => {
    const repository = fixture(context, { '.gitignore': '/node_modules/\n', 'pnpm-lock.yaml': 'base\n' })

    const added = { [PACKAGE]: '{}\n', 'src/a.ts': 'export {}\n', ...files }

    for (const [path, contents] of Object.entries(added)) {
        mkdirSync(dirname(join(repository.repository, path)), { recursive: true })
        writeFileSync(join(repository.repository, path), contents)
    }

    writeFileSync(join(repository.repository, '.gitignore'), '')
    repository.git('add', '.')
    repository.git('commit', '-m', 'stop ignoring')

    return { ...repository, candidate: repository.bundle() }
}

describe('ignored additions', () => {
    it.effect.each([
        ['a protected path', PACKAGE, ['**/package.json']],
        ['the loopfab configuration', '.loopfab/local.yaml', []],
    ] as const)('do not end the build under %s', ([, path, globs], context) =>
        Effect.gen(function* () {
            const repository = fixture(context, { '.gitignore': '/node_modules/\n/.loopfab/local.yaml\n' })
            mkdirSync(dirname(join(repository.repository, path)), { recursive: true })
            writeFileSync(join(repository.repository, path), '{}\n')
            writeFileSync(join(repository.repository, 'code.ts'), 'export {}\n')
            repository.git('add', '--force', '.')
            repository.git('commit', '-m', 'add an ignored file')
            const vm = sandboxFixture(repository.base, repository.bundle())
            const outcome = yield* runBuild(protecting(repository.input, globs)).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe('published')
            expect(repository.git('diff', '--name-only', repository.base, 'loopfab/build/fixture')).toBe('code.ts')
        }),
    )

    it.effect('do not hide a protected addition next to them', (context) =>
        Effect.gen(function* () {
            const repository = withIgnoredPackage(context, { 'packages/b/package.json': '{}\n' })
            const vm = sandboxFixture(repository.base, repository.candidate)
            const outcome = yield* runBuild(protecting(repository.input, ['**/package.json'])).pipe(
                Effect.provide(vm.layer),
            )

            expect(outcome).toMatchObject({ _tag: 'gate-changed', path: 'packages/b/package.json' })
            expect(labels(vm.events)).not.toContain('build-check')
        }),
    )

    it.effect('are not dependency changes', (context) =>
        Effect.gen(function* () {
            const repository = withIgnoredPackage(context)
            const vm = sandboxFixture(repository.base, repository.candidate)
            const outcome = yield* runBuild(protecting(repository.input, [], ['**/package.json'])).pipe(
                Effect.provide(vm.layer),
            )

            expect(outcome).toMatchObject({ _tag: 'published', dependencyFiles: [] })
        }),
    )

    it.effect('are not in the tree whose dependencies are fetched', (context) =>
        Effect.gen(function* () {
            const repository = withIgnoredPackage(context, { 'pnpm-lock.yaml': 'candidate\n' })
            const vm = sandboxFixture(repository.base, repository.candidate, undefined, fetchReplies('ok')())
            const branches: string[] = []
            const service = yield* Effect.provide(Sandbox, vm.sandbox)
            const observed = Layer.succeed(Sandbox, {
                ...service,
                create: (spec) => {
                    if (spec.label === 'dependencies') {
                        const source = spec.mounts?.find((mount) => mount.guest === '/source')?.host ?? ''
                        branches.push(
                            repository.git(
                                '--git-dir',
                                source,
                                'for-each-ref',
                                '--format=%(objectname) %(tree)',
                                'refs/heads',
                            ),
                        )
                    }

                    return service.create(spec)
                },
            })
            const outcome = yield* runBuild(withDependencies(repository.input, cacheRoot(context))).pipe(
                Effect.provide(Layer.merge(observed, makeRunStateFake())),
            )
            const checkouts = vm.events.flatMap((event) =>
                event._tag === 'Exec' && event.vm.startsWith('dependencies') && event.command.args?.includes('checkout')
                    ? [event.command.args.at(-1)]
                    : [],
            )
            const tree = repository.git('rev-parse', 'loopfab/build/fixture^{tree}')

            expect(outcome._tag).toBe('published')
            expect(branches.at(-1)).toContain(`${checkouts.at(-1)} ${tree}`)
        }),
    )

    it.effect('reuse the delta of the base when no other key file changed', (context) =>
        Effect.gen(function* () {
            const repository = withIgnoredPackage(context)
            const vm = sandboxFixture(repository.base, repository.candidate, undefined, fetchReplies('ok')())
            const input = withDependencies(repository.input, cacheRoot(context))
            const settings = Option.getOrThrow(input.dependencies)
            yield* runBuild({
                ...input,
                dependencies: Option.some({
                    ...settings,
                    settings: { ...settings.settings, key: ['pnpm-lock.yaml', '**/package.json'] },
                }),
            }).pipe(Effect.provide(vm.layer))

            expect(labels(vm.events)).toEqual(['dependencies', 'build-agent', 'build-check'])
        }),
    )
})

describe('build disputes', () => {
    const DISPUTES_TEXT = '- [sc:aaaaaaaa] "returns Hello" the test expects a comma\n'

    it.effect('takes the disputes file out of the published tree and records its text', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context, { 'code.ts': 'base\n' })
            writeFileSync(join(repository.repository, 'code.ts'), 'export {}\n')
            mkdirSync(join(repository.repository, '.loopfab-build'))
            writeFileSync(join(repository.repository, DISPUTES), DISPUTES_TEXT)
            repository.git('add', '.')
            repository.git('commit', '-m', 'dispute')
            const vm = sandboxFixture(repository.base, repository.bundle())
            const outcome = yield* runBuild(repository.input).pipe(Effect.provide(vm.sandbox))

            expect(outcome).toMatchObject({ _tag: 'published', disputes: DISPUTES_TEXT })
            const branch = outcome._tag === 'published' ? outcome.branch : ''
            expect(repository.git('ls-tree', '-r', '--name-only', branch).split('\n')).not.toContain(DISPUTES)
            const recorded = Option.getOrThrow(yield* loadRun('fixture'))
            expect(Option.getOrThrow(recorded.outcome)).toMatchObject({ disputes: DISPUTES_TEXT })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('ends no-changes when only the disputes file is added', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context, { 'code.ts': 'base\n' })
            writeCommit(repository, DISPUTES, DISPUTES_TEXT)
            const vm = sandboxFixture(repository.base, repository.bundle())
            const outcome = yield* runBuild(repository.input).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe('no-changes')
        }),
    )

    it.effect('refuses an oversized disputes file', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context, { 'code.ts': 'base\n' })
            writeCommit(repository, 'code.ts', 'export {}\n')
            writeCommit(repository, DISPUTES, 'x'.repeat(MAX_DISPUTES_BYTES + 1))
            const vm = sandboxFixture(repository.base, repository.bundle())
            const outcome = yield* runBuild(repository.input).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe('invalid-candidate')
        }),
    )
})

describe('build repair', () => {
    const failing = {
        ...passed,
        exitCode: 1,
        stdout: `${'x'.repeat(9000)}tail-of-stdout\n`,
        stderr: 'assertion failed\n',
    }

    const repairFixture = (context: Parameters<typeof fixture>[0], results: readonly (typeof passed)[]) => {
        const repository = fixture(context)
        writeCommit(repository, 'candidate.txt', 'candidate\n')
        let checks = 0
        const vm = sandboxFixture(repository.base, repository.bundle(), () =>
            Effect.sync(() => results[Math.min(checks++, results.length - 1)] ?? passed),
        )

        return { repository, vm }
    }

    it.effect('repairs a failed check in the same session and publishes the fix', (context) =>
        Effect.gen(function* () {
            const { repository, vm } = repairFixture(context, [failing, passed])
            const { prompts, input } = agentRuns(repository)
            const outcome = yield* runBuild({ ...input, maxRepairs: 2 }).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe('published')
            expect(outcome.checks.map((check) => check._tag === 'exited' && check.exitCode)).toEqual([1, 0])
            expect(prompts).toHaveLength(2)
            expect(prompts[0]).toBe('Build the fixture')
            expect(prompts[1]).toContain('`node --test` exited with code 1')
            expect(prompts[1]).toContain('tail-of-stdout')
            expect(prompts[1]).toContain('assertion failed')
            expect(prompts[1]).not.toContain('x'.repeat(8193))
            const agents = vm.events.filter((event) => event._tag === 'Created' && event.spec.label === 'build-agent')
            expect(agents).toHaveLength(1)
            expect(vm.events.filter((event) => event._tag === 'Created')).toHaveLength(3)
            expect(vm.events.at(-1)?._tag).toBe('Released')
        }),
    )

    it.effect('names the protected globs in the build and repair prompts', (context) =>
        Effect.gen(function* () {
            const { repository, vm } = repairFixture(context, [failing, passed])
            const { prompts, input } = agentRuns(repository)
            yield* runBuild({ ...protecting(input, ['nx.json']), maxRepairs: 1 }).pipe(Effect.provide(vm.layer))

            expect(prompts).toHaveLength(2)
            expect(prompts[0]).toBe('Build the fixture\n\nDo not add, delete or change files matching: nx.json.')
            expect(prompts[1]).toContain('Do not add, delete or change files matching: nx.json.')
            expect(prompts[1]).not.toMatch(/lockfile|manifest/u)
        }),
    )

    it.effect.each([0, 1])('stops after %i repairs and creates no branch', (maxRepairs, context) =>
        Effect.gen(function* () {
            const { repository, vm } = repairFixture(context, [failing])
            const { prompts, input } = agentRuns(repository)
            const outcome = yield* runBuild({ ...input, maxRepairs }).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe('check-failed')
            expect(outcome.checks).toHaveLength(maxRepairs + 1)
            expect(prompts).toHaveLength(maxRepairs + 1)
            expect(repository.git('branch', '--list', 'loopfab/build/*')).toBe('')
        }),
    )

    it.effect('reports quota during a repair with the checks that already ran', (context) =>
        Effect.gen(function* () {
            const { repository, vm } = repairFixture(context, [failing])
            const { prompts, input } = agentRuns(repository, 2)
            const outcome = yield* runBuild({ ...input, maxRepairs: 2 }).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe('quota')
            expect(outcome.checks).toHaveLength(1)
            expect(prompts).toHaveLength(2)
        }),
    )

    it.effect('keeps every candidate of a repaired run in the host repository', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            writeCommit(repository, 'candidate.txt', 'first\n')
            const first = repository.bundle()
            writeCommit(repository, 'candidate.txt', 'second\n')
            const second = repository.bundle()
            const { prompts, input } = agentRuns(repository)
            const vm = sandboxFixture(
                repository.base,
                () => (prompts.length > 1 ? second : first),
                () => Effect.succeed(failing),
            )
            const outcome = yield* runBuild({ ...input, maxRepairs: 1 }).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe('check-failed')
            expect(outcome.candidates.map((candidate) => candidate.commit)).toEqual([first.commit, second.commit])

            for (const candidate of outcome.candidates) {
                expect(candidate.ref).toBe(`refs/loopfab/candidates/build/fixture/${candidate.commit}`)
                expect(repository.git('rev-parse', candidate.ref)).toBe(candidate.commit)
            }
        }),
    )

    it.effect('keeps the candidate of a gate-changed build', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            writeCommit(repository, 'package.json', '{}\n')
            const vm = sandboxFixture(repository.base, repository.bundle())
            const outcome = yield* runBuild(protecting(repository.input, ['package.json'])).pipe(
                Effect.provide(vm.layer),
            )

            expect(outcome).toMatchObject({ _tag: 'gate-changed', path: 'package.json' })
            const [candidate] = outcome.candidates
            expect(candidate && repository.git('show', `${candidate.ref}:package.json`)).toBe('{}')
        }),
    )

    it.effect.each([-1, 1.5])('rejects maxRepairs %s', (maxRepairs, context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            const error = yield* Effect.flip(
                runBuild({ ...repository.input, maxRepairs }).pipe(
                    Effect.provide(sandboxFixture(repository.base).layer),
                ),
            )

            expect(error).toMatchObject({ phase: 'input', operation: 'validate-repairs' })
        }),
    )
})

const commitEmpty = (repository: GitFixture) => {
    repository.git('commit', '--allow-empty', '--quiet', '-m', 'moved')

    return repository.git('rev-parse', 'HEAD')
}

const progressOf = (run: RecordedRun) => ({
    status: run.status,
    pending: Option.getOrUndefined(run.pending),
    checks: run.checks.map((check) => check._tag === 'exited' && check.exitCode),
    outcome: Option.getOrUndefined(Option.map(run.outcome, (outcome) => outcome._tag)),
    checkpoint: Option.getOrUndefined(run.checkpoint),
    session: Option.isSome(run.session),
})

describe('run record', () => {
    it.effect.each([
        { $name: 'before candidates were kept', legacy: {} },
        { $name: 'with test repairs', legacy: { testRepairs: 1 } },
    ])('reads a run recorded $$name with no kept candidates', ({ legacy }) =>
        Effect.gen(function* () {
            const progress = {
                version: 1,
                base: 'b'.repeat(40),
                issue: 'fixture',
                checks: [{ _tag: 'exited', exitCode: 0, stdoutTruncated: false, stderrTruncated: false }],
                pending: Option.getOrNull(Option.none()),
                ...legacy,
                outcome: { _tag: 'published', branch: 'loopfab/build/fixture', commit: 'c'.repeat(40) },
            }
            const state = yield* RunState
            const encoder = new TextEncoder()
            const files = new Map([
                ['progress.json', encoder.encode(JSON.stringify(progress))],
                ['checks/1.stdout', encoder.encode('checked\n')],
                ['checks/1.stderr', encoder.encode('')],
            ])
            yield* state.save('fixture', { status: 'finished', checkpoint: Option.none(), files }, Option.none())

            const run = Option.getOrThrow(yield* loadRun('fixture'))

            expect(run.candidates).toEqual([])
            expect(progressOf(run)).toMatchObject({ status: 'finished', checks: [0], outcome: 'published' })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    const failing = { ...passed, exitCode: 1, stdout: 'not yet\n', stderr: 'assertion failed\n' }
    const session = { files: new Map([['sessions/rollout.jsonl', new TextEncoder().encode('conversation\n')]]) }

    const recordFixture = (context: Parameters<typeof fixture>[0], results: readonly (typeof passed)[]) => {
        const repository = fixture(context)
        writeCommit(repository, 'candidate.txt', 'candidate\n')
        const candidate = repository.bundle()
        let checks = 0
        const vm = sandboxFixture(repository.base, candidate, () =>
            Effect.sync(() => results[Math.min(checks++, results.length - 1)] ?? passed),
        )

        return { repository, vm, candidate }
    }

    const scriptedAgent = (repository: GitFixture, turns: readonly ('ok' | 'quota')[]) => {
        const prompts: string[] = []
        const restored: unknown[] = []
        const input = {
            ...repository.input,
            maxRepairs: 2,
            bindAgent: () =>
                makeAgentFake(
                    (prompt) =>
                        Effect.suspend(() => {
                            prompts.push(prompt)

                            return turns[prompts.length - 1] === 'quota' ? Effect.fail(new Quota()) : Effect.void
                        }),
                    {
                        save: Effect.succeed(Option.some(session)),
                        restore: (saved) => Effect.sync(() => void restored.push(saved)),
                    },
                ),
        }

        return { prompts, restored, input }
    }

    const recorded = Effect.fn(function* (id = 'fixture') {
        const run = yield* loadRun(id)

        expect(Option.isSome(run)).toBe(true)

        return Option.getOrThrow(run)
    })

    it.effect('records a published run as finished with its check output', (context) =>
        Effect.gen(function* () {
            const { repository, vm } = recordFixture(context, [passed])
            const { input } = scriptedAgent(repository, ['ok'])
            yield* runBuild(input).pipe(Effect.provide(vm.sandbox))
            const run = yield* recorded()

            expect(progressOf(run)).toEqual({
                status: 'finished',
                pending: undefined,
                checks: [0],
                outcome: 'published',
                checkpoint: undefined,
                session: false,
            })
            expect(run.checks[0]?.stdout).toBe('checked\n')
            expect(run.outcome).toEqual(Option.some(expect.objectContaining({ branch: 'loopfab/build/fixture' })))
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('pauses on quota in the first turn and resumes with the issue body', (context) =>
        Effect.gen(function* () {
            const { repository, vm } = recordFixture(context, [passed])
            const { prompts, input } = scriptedAgent(repository, ['quota', 'ok'])
            const first = yield* runBuild(input).pipe(Effect.provide(vm.sandbox))

            expect(first._tag).toBe('quota')
            expect(progressOf(yield* recorded())).toMatchObject({
                status: 'paused',
                pending: 'Build the fixture',
                outcome: 'quota',
                checkpoint: undefined,
            })

            const second = yield* runBuild(input).pipe(Effect.provide(vm.sandbox))

            expect(second._tag).toBe('published')
            expect(prompts).toEqual(['Build the fixture', 'Build the fixture'])
            expect(progressOf(yield* recorded())).toMatchObject({ status: 'finished', outcome: 'published' })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('checkpoints a failed check and resumes a repair paused on quota', (context) =>
        Effect.gen(function* () {
            const { repository, vm, candidate } = recordFixture(context, [failing, passed])
            const { prompts, restored, input } = scriptedAgent(repository, ['ok', 'quota', 'ok'])
            const first = yield* runBuild(input).pipe(Effect.provide(vm.sandbox))

            expect(first._tag).toBe('quota')
            expect(first.checks).toHaveLength(1)
            const paused = yield* recorded()
            expect(progressOf(paused)).toEqual({
                status: 'paused',
                pending: prompts[1],
                checks: [1],
                outcome: 'quota',
                checkpoint: candidate.commit,
                session: true,
            })
            expect(prompts[1]).toContain('`node --test` exited with code 1')

            const second = yield* runBuild(input).pipe(Effect.provide(vm.sandbox))

            expect(second._tag).toBe('published')
            expect(second.checks.map((check) => check._tag === 'exited' && check.exitCode)).toEqual([1, 0])
            expect(prompts[2]).toBe(prompts[1])
            expect(restored).toEqual([session])
            const restores = vm.events.filter(
                (event) =>
                    event._tag === 'Exec' &&
                    event.command.cmd === 'git' &&
                    (event.command.args ?? []).includes('--reset'),
            )
            expect(restores.map((event) => event._tag === 'Exec' && event.command.args)).toEqual([
                expect.arrayContaining(['read-tree', '-u', '--reset', candidate.commit]),
            ])
            expect(progressOf(yield* recorded())).toMatchObject({ status: 'finished', checks: [1, 0] })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('does not repair past the limit after a resume', (context) =>
        Effect.gen(function* () {
            const { repository, vm } = recordFixture(context, [failing])
            const { prompts, input } = scriptedAgent(repository, ['ok', 'quota', 'ok', 'ok'])
            yield* runBuild({ ...input, maxRepairs: 1 }).pipe(Effect.provide(vm.sandbox))
            const outcome = yield* runBuild({ ...input, maxRepairs: 1 }).pipe(Effect.provide(vm.sandbox))

            expect(outcome._tag).toBe('check-failed')
            expect(outcome.checks).toHaveLength(2)
            expect(prompts).toHaveLength(3)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('records kept candidates across a resume', (context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            writeCommit(repository, 'candidate.txt', 'candidate\n')
            const { input } = scriptedAgent(repository, ['ok', 'quota'])
            const vm = sandboxFixture(repository.base, repository.bundle(), () => Effect.succeed(failing))
            const outcome = yield* runBuild({ ...input, maxRepairs: 1 }).pipe(Effect.provide(vm.sandbox))

            expect(outcome._tag).toBe('quota')
            const run = yield* recorded()
            expect(run.candidates).toEqual([
                {
                    commit: run.checkpoint.pipe(Option.getOrThrow),
                    ref: `refs/loopfab/candidates/build/fixture/${Option.getOrThrow(run.checkpoint)}`,
                    changedTests: [],
                    dependencyFiles: [],
                },
            ])
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('keeps the last save when the build fails', (context) =>
        Effect.gen(function* () {
            const { repository } = recordFixture(context, [passed])
            const { input } = scriptedAgent(repository, ['ok'])
            const failing = makeSandboxFake({ failCreate: 'no capacity' })
            const error = yield* Effect.flip(runBuild(input).pipe(Effect.provide(failing.layer)))

            expect(error).toMatchObject({ phase: 'capture', operation: 'create-vm' })
            expect(progressOf(yield* recorded())).toMatchObject({
                status: 'running',
                pending: 'Build the fixture',
                outcome: undefined,
            })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect.each(['finished', 'moved base', 'changed issue'] as const)(
        'refuses to resume a run with a %s',
        (kind, context) =>
            Effect.gen(function* () {
                const { repository, vm } = recordFixture(context, [passed])
                const { input } = scriptedAgent(repository, [kind === 'finished' ? 'ok' : 'quota'])
                yield* runBuild(input).pipe(Effect.provide(vm.sandbox))
                const changed: BuildInput = {
                    finished: input,
                    'moved base': { ...input, base: commitEmpty(repository) },
                    'changed issue': { ...input, workItem: { id: 'fixture', body: 'Something else' } },
                }[kind]
                const error = yield* Effect.flip(runBuild(changed).pipe(Effect.provide(vm.sandbox)))

                expect(error).toMatchObject({ phase: 'input', operation: 'resume-run' })
                expect(error.detail).toContain(
                    {
                        finished: 'has already finished',
                        'moved base': `started from ${repository.base}`,
                        'changed issue': 'issue of run fixture changed',
                    }[kind],
                )
            }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('fails in phase state when another process advanced the run', (context) =>
        Effect.gen(function* () {
            const { repository, vm } = recordFixture(context, [passed])
            const { input } = scriptedAgent(repository, ['ok'])
            const state = yield* RunState
            const racing = Layer.succeed(RunState, {
                ...state,
                save: (id, snapshot, expected) =>
                    state.save(id, snapshot, Option.none()).pipe(Effect.andThen(state.save(id, snapshot, expected))),
            })
            const error = yield* Effect.flip(runBuild(input).pipe(Effect.provide([vm.sandbox, racing])))

            expect(error).toMatchObject({ phase: 'state', operation: 'save-run' })
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})

const cacheRoot = (context: TestContext) => {
    const root = mkdtempSync(join(tmpdir(), 'loopfab-build-deps-'))
    context.onTestFinished(() => rmSync(root, { recursive: true, force: true }))

    return root
}

const fetchReplies =
    (...replies: readonly ('ok' | 'fail' | 'timeout')[]) =>
    () => {
        let calls = 0

        return (command: Command) =>
            Effect.suspend(() => {
                const reply = replies[Math.min(calls, replies.length - 1)]
                calls += 1

                if (reply === 'timeout') {
                    return Effect.fail(
                        new CommandTimeout({
                            vm: 'dependencies',
                            command: 'fetch',
                            timeoutMs: command.timeoutMs ?? 0,
                            stdout: '',
                            stderr: 'partial',
                        }),
                    )
                }

                return Effect.succeed(
                    reply === 'ok' ? {} : { exitCode: 1, stderr: 'ERR_PNPM_NO_MATURE_MATCHING_VERSION' },
                )
            })
    }

const labels = (events: readonly FakeEvent[]) =>
    events.flatMap((event) => (event._tag === 'Created' ? [event.spec.label] : []))

const lockfileChange = (context: TestContext) => {
    const repository = fixture(context, { 'pnpm-lock.yaml': 'base\n' })
    writeCommit(repository, 'pnpm-lock.yaml', 'candidate\n')

    return repository
}

describe('agent mounts', () => {
    it.effect('reach the agent but not the dependency and check VMs', (context) =>
        Effect.gen(function* () {
            const repository = lockfileChange(context)
            const vm = sandboxFixture(repository.base, repository.bundle(), undefined, fetchReplies('ok')())
            yield* runBuild({
                ...withDependencies(repository.input, cacheRoot(context)),
                agentMounts: [{ host: repository.repository, guest: '/skills' }],
            }).pipe(Effect.provide(vm.layer))

            expect(labels(vm.events)).toEqual(['dependencies', 'build-agent', 'dependencies', 'build-check'])
            expect(
                vm.events.flatMap((event) =>
                    event._tag === 'Created' && event.spec.mounts.some((mount) => mount.guest === '/skills')
                        ? [event.spec.label]
                        : [],
                ),
            ).toEqual(['build-agent'])
        }),
    )
})

describe('dependency deltas', () => {
    it.effect('fetches the base delta for the agent and the candidate delta for the check', (context) =>
        Effect.gen(function* () {
            const repository = lockfileChange(context)
            const vm = sandboxFixture(repository.base, repository.bundle(), undefined, fetchReplies('ok')())
            const outcome = yield* runBuild(withDependencies(repository.input, cacheRoot(context))).pipe(
                Effect.provide(vm.layer),
            )

            expect(outcome._tag).toBe('published')
            expect(labels(vm.events)).toEqual(['dependencies', 'build-agent', 'dependencies', 'build-check'])

            for (const event of vm.events) {
                if (event._tag === 'Created' && event.spec.label !== 'dependencies') {
                    expect(event.spec.mounts.map((mount) => mount.guest)).toContain('/loopfab-dependencies')
                }
            }
        }),
    )

    it.effect.each([
        ['fail', { _tag: 'exited', exitCode: 1, stderr: 'ERR_PNPM_NO_MATURE_MATCHING_VERSION' }],
        ['timeout', { _tag: 'timed-out', timeoutMs: 60_000 }],
    ] as const)('a candidate fetch that ends with %s is a failed check without a check VM', ([reply, check], context) =>
        Effect.gen(function* () {
            const repository = lockfileChange(context)
            const vm = sandboxFixture(repository.base, repository.bundle(), undefined, fetchReplies('ok', reply)())
            const outcome = yield* runBuild(withDependencies(repository.input, cacheRoot(context))).pipe(
                Effect.provide(vm.layer),
            )

            expect(outcome).toMatchObject({ _tag: 'check-failed', check })
            expect(labels(vm.events)).not.toContain('build-check')
        }),
    )

    it.effect('gives the fetch output to the repair turn', (context) =>
        Effect.gen(function* () {
            const repository = lockfileChange(context)
            const vm = sandboxFixture(repository.base, repository.bundle(), undefined, fetchReplies('ok', 'fail')())
            const { prompts, input } = agentRuns(repository)
            yield* runBuild({ ...withDependencies(input, cacheRoot(context)), maxRepairs: 1 }).pipe(
                Effect.provide(vm.layer),
            )

            expect(prompts[1]).toContain(`\`${FETCH_COMMAND}\` exited with code 1`)
            expect(prompts[1]).toContain('ERR_PNPM_NO_MATURE_MATCHING_VERSION')
        }),
    )

    it.effect('stops before the agent runs when the base does not fetch', (context) =>
        Effect.gen(function* () {
            const repository = lockfileChange(context)
            const vm = sandboxFixture(repository.base, repository.bundle(), undefined, fetchReplies('fail')())
            const failure = yield* runBuild(withDependencies(repository.input, cacheRoot(context))).pipe(
                Effect.provide(vm.layer),
                Effect.flip,
            )

            expect(failure).toMatchObject({ phase: 'capture', operation: 'fetch-dependencies' })
            expect(labels(vm.events)).toEqual(['dependencies'])
        }),
    )
})
