import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { AgentError, Quota } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { CommandTimeout } from '@loopfab/sandbox'
import { Cause, Deferred, Effect, Fiber, Redacted } from 'effect'

import { runBuild } from '../index.ts'

import { fixture, sandboxFixture } from './fixture.ts'
import type { GitFixture } from './fixture.ts'

const passed = { exitCode: 0, stdout: 'checked\n', stderr: '', stdoutTruncated: false, stderrTruncated: false }

const writeCommit = (repository: GitFixture, path: string, contents: string) => {
    mkdirSync(dirname(join(repository.repository, path)), { recursive: true })
    writeFileSync(join(repository.repository, path), contents)
    repository.git('add', '-f', '--', path)
    repository.git('commit', '-m', 'guest change')
}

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

            expect(result).toEqual({ ...expected, id: 'fixture', base: repository.base, checks: [] })
            expect(vm.events.filter((event) => event._tag === 'Created')).toHaveLength(1)
            expect(vm.events.at(-1)?._tag).toBe('Released')
            expect(existsSync(source)).toBe(false)
            expect(repository.git('branch', '--list', 'loopfab/*')).toBe('')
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

            expect(failure).toMatchObject({ _tag: 'BuildFailure', phase: 'input', operation: 'resolve-base' })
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
            expect(repository.git('branch', '--list', 'loopfab/*')).toBe('')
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
            expect(repository.git('branch', '--list', 'loopfab/*')).toBe('')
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
                expect(repository.git('branch', '--list', 'loopfab/*')).toBe('')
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
                const outcome = yield* runBuild(repository.input).pipe(Effect.provide(vm.layer))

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
    ])('rejects a workspace configuration %s of %s before checking', ([change, path], context) =>
        Effect.gen(function* () {
            const repository = fixture(context, change === 'add' ? {} : { [path]: 'base\n' })
            writeCommit(repository, path, 'candidate\n')
            const vm = sandboxFixture(repository.base, repository.bundle())
            const outcome = yield* runBuild(repository.input).pipe(Effect.provide(vm.layer))

            expect(outcome).toMatchObject({ _tag: 'gate-changed', path })
            expect(vm.events.filter((event) => event._tag === 'Created')).toHaveLength(1)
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
    ])('rejects a %s of the existing test %s before checking', ([change, path], context) =>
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

            const vm = sandboxFixture(repository.base, repository.bundle())
            const outcome = yield* runBuild(repository.input).pipe(Effect.provide(vm.layer))

            expect(outcome).toMatchObject({ _tag: 'gate-changed', path })
            expect(vm.events.filter((event) => event._tag === 'Created')).toHaveLength(1)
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
                    secret: { host: 'gateway.example.test', env: 'AGENT_KEY', value: Redacted.make('fixture-secret') },
                },
            }).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe('published')

            if (outcome._tag !== 'published') {
                return
            }

            expect(outcome.branch).toBe('loopfab/fixture')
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

    it.effect.each(['failure', 'timeout', 'conflict'])('reports %s and leaves the ref unchanged', (kind, context) =>
        Effect.gen(function* () {
            const repository = fixture(context)
            writeCommit(repository, 'candidate.txt', 'candidate\n')
            const vm = sandboxFixture(repository.base, repository.bundle(), (command) =>
                Effect.gen(function* () {
                    if (kind === 'conflict') {
                        repository.git('branch', 'loopfab/fixture', repository.base)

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
            expect(repository.git('branch', '--list', 'loopfab/*')).toBe(kind === 'conflict' ? 'loopfab/fixture' : '')

            if (kind === 'conflict') {
                expect(repository.git('rev-parse', 'loopfab/fixture')).toBe(repository.base)
            }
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
            expect(repository.git('branch', '--list', 'loopfab/*')).toBe('')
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

    it.effect.each([0, 1])('stops after %i repairs and creates no branch', (maxRepairs, context) =>
        Effect.gen(function* () {
            const { repository, vm } = repairFixture(context, [failing])
            const { prompts, input } = agentRuns(repository)
            const outcome = yield* runBuild({ ...input, maxRepairs }).pipe(Effect.provide(vm.layer))

            expect(outcome._tag).toBe('check-failed')
            expect(outcome.checks).toHaveLength(maxRepairs + 1)
            expect(prompts).toHaveLength(maxRepairs + 1)
            expect(repository.git('branch', '--list', 'loopfab/*')).toBe('')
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
