import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { EventReporter } from '@loopfab/contracts'
import type { RunEvent } from '@loopfab/contracts'
import { Cause, Effect, Fiber, Option } from 'effect'
import { vi } from 'vitest'

import { publishTree } from '../check.ts'
import { scratchDirectory, seedSource } from '../git.ts'
import * as git from '../git.ts'
import type { AttemptInput } from '../model.ts'

const run = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } }).trim()

const repositoryFixture = (onTestFinished: (cleanup: () => void) => void) => {
    const repository = mkdtempSync(join(tmpdir(), 'loopfab-publish-'))
    onTestFinished(() => rmSync(repository, { recursive: true, force: true }))
    run(repository, 'init', '--quiet', '--initial-branch=main')
    run(repository, 'config', 'user.name', 'Ada')
    run(repository, 'config', 'user.email', 'ada@example.com')
    run(repository, 'config', 'commit.gpgsign', 'false')
    writeFileSync(join(repository, 'a.txt'), 'a\n')
    run(repository, 'add', '.')
    run(repository, 'commit', '--quiet', '-m', 'base')

    return repository
}

const inputOf = (repository: string, base: string): AttemptInput => ({
    repository,
    base,
    identity: { name: 'Ada', email: 'ada@example.com', timestamp: 1_700_000_000 },
    message: 'loopfab: spec',
    agentVm: { label: 'agent', image: 'unused' },
    bindAgent: () => {
        throw new Error('no agent in this test')
    },
})

const publish = (repository: string, base: string, expected: Option.Option<string>) =>
    Effect.scoped(
        Effect.gen(function* () {
            const directory = yield* scratchDirectory
            const source = yield* seedSource(directory, repository, base)
            const tree = run(repository, 'rev-parse', base + '^{tree}')

            return yield* publishTree(inputOf(repository, base), repository, source, tree, 'loopfab/spec/x', expected)
        }),
    )

describe('publishing a tree', () => {
    it.effect('reports publication for the created branch and omits conflicting updates', ({ onTestFinished }) =>
        Effect.gen(function* () {
            const repository = repositoryFixture(onTestFinished)
            const base = run(repository, 'rev-parse', 'HEAD')
            const events: RunEvent[] = []
            const attempt = publish(repository, base, Option.none()).pipe(
                Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
            )
            const first = yield* attempt

            expect(first).toMatchObject({ _tag: 'published', branch: 'loopfab/spec/x' })
            expect(yield* attempt).toEqual({ _tag: 'branch-conflict' })
            expect(events).toEqual([
                {
                    type: 'published',
                    data: { branch: 'loopfab/spec/x', commit: run(repository, 'rev-parse', 'loopfab/spec/x') },
                },
            ])
        }),
    )

    it.effect('moves the branch from the expected commit', ({ onTestFinished }) =>
        Effect.gen(function* () {
            const repository = repositoryFixture(onTestFinished)
            const base = run(repository, 'rev-parse', 'HEAD')
            const first = yield* publish(repository, base, Option.none())
            const tip = first._tag === 'published' ? first.commit : ''
            const second = yield* publish(repository, tip, Option.some(tip))

            expect(second._tag).toBe('published')
            expect(run(repository, 'rev-parse', 'loopfab/spec/x')).toBe(second._tag === 'published' && second.commit)
            expect(run(repository, 'rev-parse', 'loopfab/spec/x^')).toBe(tip)
        }),
    )

    it.effect('reports a conflict when the branch moved or is missing', ({ onTestFinished }) =>
        Effect.gen(function* () {
            const repository = repositoryFixture(onTestFinished)
            const base = run(repository, 'rev-parse', 'HEAD')

            expect(yield* publish(repository, base, Option.some(base))).toEqual({ _tag: 'branch-conflict' })
            expect(run(repository, 'branch', '--list', 'loopfab/spec/x')).toBe('')

            const first = yield* publish(repository, base, Option.none())
            const tip = first._tag === 'published' ? first.commit : ''

            expect(yield* publish(repository, base, Option.some(base))).toEqual({ _tag: 'branch-conflict' })
            expect(run(repository, 'rev-parse', 'loopfab/spec/x')).toBe(tip)
        }),
    )
})

it.effect('reports a committed ref update when interrupted immediately after the write', ({ onTestFinished }) =>
    Effect.gen(function* () {
        const repository = repositoryFixture(onTestFinished)
        const base = run(repository, 'rev-parse', 'HEAD')
        const original = git.runGit
        const mock = vi.spyOn(git, 'runGit').mockImplementation((...args) => {
            const execute = original(...args)

            return args[2] === 'create-branch'
                ? execute.pipe(
                      Effect.tap(() => Effect.withFiber((fiber) => Effect.sync(() => fiber.interruptUnsafe()))),
                  )
                : execute
        })
        onTestFinished(() => mock.mockRestore())
        const events: RunEvent[] = []
        const fiber = yield* publish(repository, base, Option.none()).pipe(
            Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
            Effect.forkChild,
        )
        const exit = yield* Fiber.await(fiber)
        expect(exit._tag === 'Failure' && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
        expect(events).toEqual([
            {
                type: 'published',
                data: { branch: 'loopfab/spec/x', commit: run(repository, 'rev-parse', 'loopfab/spec/x') },
            },
        ])
    }),
)
