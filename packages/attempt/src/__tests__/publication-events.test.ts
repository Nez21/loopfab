import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it } from '@effect/vitest'
import { EventReporter } from '@loopfab/contracts'
import type { RunEvent } from '@loopfab/contracts'
import { Effect, Option } from 'effect'

import { publishTree } from '../check.ts'
import { scratchDirectory, seedSource } from '../git.ts'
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

it.effect('reports publication only after a successful ref update', ({ onTestFinished }) =>
    Effect.gen(function* () {
        const repository = repositoryFixture(onTestFinished)
        const base = run(repository, 'rev-parse', 'HEAD')
        const events: RunEvent[] = []
        const emit = (_: unknown, event: RunEvent) => Effect.sync(() => void events.push(event))
        const attempt = publish(repository, base, Option.none()).pipe(Effect.provideService(EventReporter, emit))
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
