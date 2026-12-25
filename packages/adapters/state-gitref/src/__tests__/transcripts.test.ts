import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { Telemetry, Transcripts } from '@loopfab/contracts'
import { Effect, Layer, Option } from 'effect'
import type { TestContext } from 'vitest'

import { makeGitTelemetry, makeGitTranscripts } from '../index.ts'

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
    const path = mkdtempSync(join(tmpdir(), 'loopfab-transcripts-test-'))
    context.onTestFinished(() => rmSync(path, { recursive: true, force: true }))
    git(path, 'init', '-q', '-b', 'main')
    writeFileSync(join(path, 'README.md'), 'fixture\n')
    git(path, 'add', 'README.md')
    git(path, 'commit', '-q', '-m', 'base')

    return path
}

describe('git ref transcripts', () => {
    it.live('keeps each transcript as its own file, numbered in order', (context) => {
        const path = repository(context)

        return Effect.gen(function* () {
            const transcripts = yield* Transcripts
            yield* transcripts.add('fix-widget', 't1\n')
            yield* transcripts.add('fix-widget', 't2\n')

            expect(yield* transcripts.list('fix-widget')).toEqual([1, 2])
            expect(yield* transcripts.read('fix-widget', 1)).toEqual(Option.some('t1\n'))
            expect(yield* transcripts.read('fix-widget', 2)).toEqual(Option.some('t2\n'))
            expect(yield* transcripts.read('fix-widget', 3)).toEqual(Option.none())
            expect(git(path, 'rev-list', '--count', 'refs/loopfab/transcripts/fix-widget')).toBe('2')
            expect(git(path, 'ls-tree', '--name-only', 'refs/loopfab/transcripts/fix-widget')).toBe(
                '0001.jsonl\n0002.jsonl',
            )
        }).pipe(Effect.provide(makeGitTranscripts(path)))
    })

    it.live('reads a work item without transcripts as none', (context) =>
        Effect.gen(function* () {
            const transcripts = yield* Transcripts

            expect(yield* transcripts.list('fix-widget')).toEqual([])
            expect(yield* transcripts.read('fix-widget', 1)).toEqual(Option.none())
        }).pipe(Effect.provide(makeGitTranscripts(repository(context)))),
    )

    it.live('keeps both transcripts of concurrent additions', (context) =>
        Effect.gen(function* () {
            const transcripts = yield* Transcripts
            yield* transcripts.add('fix-widget', 't1')
            yield* Effect.all([transcripts.add('fix-widget', 't2'), transcripts.add('fix-widget', 't3')], {
                concurrency: 'unbounded',
            })
            const numbers = yield* transcripts.list('fix-widget')
            const kept = yield* Effect.forEach(numbers, (number) => transcripts.read('fix-widget', number))

            expect(numbers).toEqual([1, 2, 3])
            expect(
                kept.map((text) => Option.getOrThrow(text)).toSorted((left, right) => left.localeCompare(right)),
            ).toEqual(['t1', 't2', 't3'])
        }).pipe(Effect.provide(makeGitTranscripts(repository(context)))),
    )

    it.live('leaves telemetry, branches and the worktree unchanged', (context) => {
        const path = repository(context)

        return Effect.gen(function* () {
            yield* (yield* Telemetry).append('fix-widget', 'e1')
            const before = git(path, 'for-each-ref')
            yield* (yield* Transcripts).add('fix-widget', 't1')

            expect(git(path, 'for-each-ref', '--exclude=refs/loopfab/transcripts/')).toBe(before)
            expect(git(path, 'status', '--porcelain')).toBe('')
        }).pipe(Effect.provide(Layer.merge(makeGitTelemetry(path), makeGitTranscripts(path))))
    })

    it.live('refuses an invalid work item ID before writing', (context) => {
        const path = repository(context)

        return Effect.gen(function* () {
            const transcripts = yield* Transcripts

            expect((yield* Effect.flip(transcripts.add('Fix_Widget', 't1')))._tag).toBe('transcript-error')
            expect((yield* Effect.flip(transcripts.list('Fix_Widget')))._tag).toBe('transcript-error')
            expect((yield* Effect.flip(transcripts.read('Fix_Widget', 1)))._tag).toBe('transcript-error')
            expect(git(path, 'for-each-ref', 'refs/loopfab/')).toBe('')
        }).pipe(Effect.provide(makeGitTranscripts(path)))
    })
})
