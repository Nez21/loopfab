import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { Benchmarks, Telemetry } from '@loopfab/contracts'
import { Effect, Layer, Option } from 'effect'
import type { TestContext } from 'vitest'

import { makeGitBenchmarks, makeGitTelemetry } from '../index.ts'

const GIT_ENV = {
    PATH: process.env['PATH'],
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
}

const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', env: GIT_ENV }).trim()

const repository = (context: TestContext) => {
    const path = mkdtempSync(join(tmpdir(), 'loopfab-benchmarks-test-'))
    context.onTestFinished(() => rmSync(path, { recursive: true, force: true }))
    git(path, 'init', '-q', '-b', 'main')
    writeFileSync(join(path, 'README.md'), 'fixture\n')
    git(path, 'add', 'README.md')
    git(path, 'commit', '-q', '-m', 'base')

    return path
}

describe('git ref benchmarks', () => {
    it.live('keeps one commit per append on its own ref', (context) => {
        const path = repository(context)

        return Effect.gen(function* () {
            const benchmarks = yield* Benchmarks
            yield* benchmarks.append('fix-tasks', '{"n":1}')
            yield* benchmarks.append('fix-tasks', '{"n":2}')

            expect(yield* benchmarks.read('fix-tasks')).toEqual(Option.some(['{"n":1}', '{"n":2}']))
            expect(git(path, 'rev-list', '--count', 'refs/loopfab/benchmarks/fix-tasks')).toBe('2')
            expect(git(path, 'ls-tree', '--name-only', 'refs/loopfab/benchmarks/fix-tasks')).toBe('results.jsonl')
            expect(git(path, 'status', '--porcelain')).toBe('')
        }).pipe(Effect.provide(makeGitBenchmarks(path)))
    })

    it.live('reads a work item without a log as none', (context) =>
        Effect.gen(function* () {
            expect(yield* (yield* Benchmarks).read('fix-tasks')).toEqual(Option.none())
        }).pipe(Effect.provide(makeGitBenchmarks(repository(context)))),
    )

    it.live('keeps both entries of concurrent appends', (context) =>
        Effect.gen(function* () {
            const benchmarks = yield* Benchmarks
            yield* benchmarks.append('fix-tasks', 'e1')
            yield* Effect.all([benchmarks.append('fix-tasks', 'e2'), benchmarks.append('fix-tasks', 'e3')], {
                concurrency: 'unbounded',
            })
            const entries = Option.getOrThrow(yield* benchmarks.read('fix-tasks'))

            expect(entries[0]).toBe('e1')
            expect(entries.toSorted((left, right) => left.localeCompare(right))).toEqual(['e1', 'e2', 'e3'])
        }).pipe(Effect.provide(makeGitBenchmarks(repository(context)))),
    )

    it.live('leaves the telemetry of the work item alone', (context) => {
        const path = repository(context)

        return Effect.gen(function* () {
            yield* (yield* Telemetry).append('fix-tasks', 't1')
            const before = git(path, 'rev-parse', 'refs/loopfab/telemetry/fix-tasks')
            yield* (yield* Benchmarks).append('fix-tasks', 's1')

            expect(git(path, 'rev-parse', 'refs/loopfab/telemetry/fix-tasks')).toBe(before)
            expect(yield* (yield* Telemetry).read('fix-tasks')).toEqual(Option.some(['t1']))
        }).pipe(Effect.provide(Layer.merge(makeGitBenchmarks(path), makeGitTelemetry(path))))
    })

    it.live.each([
        ['an invalid work item ID', 'Fix_Widget', 'e1'],
        ['an entry with a newline', 'fix-tasks', 'a\nb'],
    ] as const)('refuses %s before writing', ([, id, entry], context) => {
        const path = repository(context)

        return Effect.gen(function* () {
            const error = yield* Effect.flip((yield* Benchmarks).append(id, entry))

            expect(error._tag).toBe('benchmarks-error')
            expect(git(path, 'for-each-ref', 'refs/loopfab/')).toBe('')
        }).pipe(Effect.provide(makeGitBenchmarks(path)))
    })
})
