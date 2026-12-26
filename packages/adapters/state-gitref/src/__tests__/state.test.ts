import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { RunState } from '@loopfab/contracts'
import type { RunSnapshot } from '@loopfab/contracts'
import { Effect, Option, Result } from 'effect'
import type { TestContext } from 'vitest'

import { makeGitRunState as makeGitReferenceState } from '../index.ts'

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
    const path = mkdtempSync(join(tmpdir(), 'loopfab-state-test-'))
    context.onTestFinished(() => rmSync(path, { recursive: true, force: true }))
    git(path, 'init', '-q', '-b', 'main')
    writeFileSync(join(path, 'README.md'), 'fixture\n')
    git(path, 'add', 'README.md')
    git(path, 'commit', '-q', '-m', 'base')

    return path
}

const bytes = (text: string) => new TextEncoder().encode(text)
const snapshot = (
    status: RunSnapshot['status'],
    files: Record<string, Uint8Array | string> = {},
    checkpoint?: string,
): RunSnapshot => ({
    status,
    checkpoint: Option.fromUndefinedOr(checkpoint),
    files: new Map(Object.entries(files).map(([path, data]) => [path, typeof data === 'string' ? bytes(data) : data])),
})

const references = (path: string) => git(path, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/loopfab/')

describe('git ref run state', () => {
    it.effect('round-trips status, files and binary content', (context) => {
        const path = repository(context)
        const binary = Uint8Array.from([0, 10, 255, 10, 0, 1, 2])

        return Effect.gen(function* () {
            const state = yield* RunState
            const revision = yield* state.save(
                'fix-widget',
                snapshot('running', { 'progress.json': '{"turn":1}\n', 'session/a/rollout.jsonl': binary, empty: '' }),
                Option.none(),
            )
            const loaded = yield* state.load('fix-widget')
            expect.assert(Option.isSome(loaded))
            expect(loaded.value.revision).toBe(revision)
            expect(loaded.value.status).toBe('running')
            expect(Option.isNone(loaded.value.checkpoint)).toBe(true)
            expect(Object.fromEntries(loaded.value.files)).toEqual({
                empty: new Uint8Array(),
                'progress.json': bytes('{"turn":1}\n'),
                'session/a/rollout.jsonl': binary,
            })
            expect(yield* state.list).toEqual([{ id: 'fix-widget', status: 'running', revision }])
            expect(Option.isNone(yield* state.load('other'))).toBe(true)
        }).pipe(Effect.provide(makeGitReferenceState(path, 'build')))
    })

    it.effect(
        'loads a run whose files together exceed 64 MiB',
        (context) => {
            const session = Buffer.alloc(64 * 1024 * 1024, 'session\n')
            const output = Buffer.alloc(1024 * 1024, 'output\n')

            return Effect.gen(function* () {
                const state = yield* RunState
                yield* state.save('fix-widget', snapshot('paused', { session, output, empty: '' }), Option.none())
                const { files } = Option.getOrThrow(yield* state.load('fix-widget'))

                expect(files.size).toBe(3)
                expect(session.equals(files.get('session') ?? new Uint8Array())).toBe(true)
                expect(output.equals(files.get('output') ?? new Uint8Array())).toBe(true)
                expect(files.get('empty')).toHaveLength(0)
            }).pipe(Effect.provide(makeGitReferenceState(repository(context), 'build')))
        },
        30_000,
    )

    it.effect('loads a run without files', (context) =>
        Effect.gen(function* () {
            const state = yield* RunState
            yield* state.save('fix-widget', snapshot('running'), Option.none())

            expect(Option.getOrThrow(yield* state.load('fix-widget')).files.size).toBe(0)
        }).pipe(Effect.provide(makeGitReferenceState(repository(context), 'build'))),
    )

    it.effect('keeps every save in first-parent history', (context) => {
        const path = repository(context)

        return Effect.gen(function* () {
            const state = yield* RunState
            const first = yield* state.save('fix-widget', snapshot('running'), Option.none())
            const second = yield* state.save('fix-widget', snapshot('paused'), Option.some(first))
            const third = yield* state.save('fix-widget', snapshot('finished'), Option.some(second))
            expect(git(path, 'rev-list', '--first-parent', 'refs/loopfab/runs/build/fix-widget').split('\n')).toEqual([
                third,
                second,
                first,
            ])
            expect(git(path, 'log', '-1', '--format=%s %an', third)).toBe('loopfab run fix-widget: finished loopfab')
            expect(git(path, 'ls-tree', '--name-only', third)).toBe('run.json')
        }).pipe(Effect.provide(makeGitReferenceState(path, 'build')))
    })

    it.effect('sets and deletes the checkpoint ref with the run ref', (context) => {
        const path = repository(context)
        const checkpoint = git(path, 'rev-parse', 'HEAD')

        return Effect.gen(function* () {
            const state = yield* RunState
            const first = yield* state.save('fix-widget', snapshot('paused', {}, checkpoint), Option.none())
            expect(references(path)).toBe(
                `refs/loopfab/checkpoints/build/fix-widget ${checkpoint}\nrefs/loopfab/runs/build/fix-widget ${first}`,
            )
            const loaded = yield* state.load('fix-widget')
            expect.assert(Option.isSome(loaded))
            expect(loaded.value.checkpoint).toEqual(Option.some(checkpoint))
            const second = yield* state.save('fix-widget', snapshot('finished'), Option.some(first))
            expect(references(path)).toBe(`refs/loopfab/runs/build/fix-widget ${second}`)
        }).pipe(Effect.provide(makeGitReferenceState(path, 'build')))
    })

    it.effect('rejects stale and duplicate saves without moving references', (context) => {
        const path = repository(context)

        return Effect.gen(function* () {
            const state = yield* RunState
            const first = yield* state.save('fix-widget', snapshot('running'), Option.none())
            const second = yield* state.save('fix-widget', snapshot('paused'), Option.some(first))
            const stale = yield* Effect.result(state.save('fix-widget', snapshot('finished'), Option.some(first)))
            const duplicate = yield* Effect.result(state.save('fix-widget', snapshot('running'), Option.none()))
            expect.assert(Result.isFailure(stale) && Result.isFailure(duplicate))
            expect(stale.failure).toMatchObject({ _tag: 'run-conflict', id: 'fix-widget' })
            expect(duplicate.failure).toMatchObject({ _tag: 'run-conflict', id: 'fix-widget' })
            expect(references(path)).toBe(`refs/loopfab/runs/build/fix-widget ${second}`)
        }).pipe(Effect.provide(makeGitReferenceState(path, 'build')))
    })

    it.effect.each([
        ['an invalid id', 'Fix Widget', snapshot('running')],
        ['a path outside the files folder', 'fix-widget', snapshot('running', { '../run.json': '{}' })],
        ['a .git path', 'fix-widget', snapshot('running', { 'a/.git/config': '' })],
        ['a malformed checkpoint', 'fix-widget', snapshot('running', {}, 'HEAD')],
        ['a missing checkpoint', 'fix-widget', snapshot('running', {}, 'a'.repeat(40))],
    ] as const)('rejects %s before writing', ([, id, input], context) => {
        const path = repository(context)

        return Effect.gen(function* () {
            const state = yield* RunState
            const result = yield* Effect.result(state.save(id, input, Option.none()))
            expect.assert(Result.isFailure(result))
            expect(result.failure._tag).toBe('run-state-error')
            expect(references(path)).toBe('')
        }).pipe(Effect.provide(makeGitReferenceState(path, 'build')))
    })

    it.effect('rejects a checkpoint that is not a commit', (context) => {
        const path = repository(context)
        const tree = git(path, 'rev-parse', 'HEAD^{tree}')

        return Effect.gen(function* () {
            const state = yield* RunState
            const result = yield* Effect.result(state.save('fix-widget', snapshot('running', {}, tree), Option.none()))
            expect.assert(Result.isFailure(result))
            expect(result.failure).toMatchObject({ _tag: 'run-state-error', operation: 'verify-checkpoint' })
        }).pipe(Effect.provide(makeGitReferenceState(path, 'build')))
    })

    it.effect('does not run repository hooks', (context) => {
        const path = repository(context)
        const hooks = join(path, 'hooks')
        mkdirSync(hooks)
        writeFileSync(join(hooks, 'reference-transaction'), `#!/bin/sh\ntouch "${join(path, 'hooked')}"\n`)
        chmodSync(join(hooks, 'reference-transaction'), 0o755)
        git(path, 'config', 'core.hooksPath', hooks)
        git(path, 'update-ref', 'refs/heads/probe', 'HEAD')
        expect(existsSync(join(path, 'hooked'))).toBe(true)
        rmSync(join(path, 'hooked'))

        return Effect.gen(function* () {
            const state = yield* RunState
            yield* state.save('fix-widget', snapshot('running', { a: 'b' }), Option.none())
            expect(existsSync(join(path, 'hooked'))).toBe(false)
        }).pipe(Effect.provide(makeGitReferenceState(path, 'build')))
    })

    it.effect('refuses to load a run tree it did not write', (context) => {
        const path = repository(context)
        const tree = git(path, 'rev-parse', 'HEAD^{tree}')
        const commit = git(path, 'commit-tree', tree, '-m', 'foreign')
        git(path, 'update-ref', 'refs/loopfab/runs/build/fix-widget', commit)

        return Effect.gen(function* () {
            const state = yield* RunState
            const loaded = yield* Effect.result(state.load('fix-widget'))
            const listed = yield* Effect.result(state.list)
            expect.assert(Result.isFailure(loaded) && Result.isFailure(listed))
            expect(loaded.failure).toMatchObject({ _tag: 'run-state-error', operation: 'read-tree' })
            expect(listed.failure._tag).toBe('run-state-error')
        }).pipe(Effect.provide(makeGitReferenceState(path, 'build')))
    })

    it.effect('keeps each stage apart', (context) => {
        const path = repository(context)

        return Effect.gen(function* () {
            const spec = yield* RunState.pipe(Effect.provide(makeGitReferenceState(path, 'spec')))
            const build = yield* RunState.pipe(Effect.provide(makeGitReferenceState(path, 'build')))
            const revision = yield* spec.save('fix-widget', snapshot('paused'), Option.none())

            expect(Option.isNone(yield* build.load('fix-widget'))).toBe(true)
            expect(yield* build.list).toEqual([])
            expect(yield* spec.list).toEqual([{ id: 'fix-widget', status: 'paused', revision }])
            expect(references(path)).toBe(`refs/loopfab/runs/spec/fix-widget ${revision}`)
        })
    })

    it.effect.each(['../x', 'Build', ''])('rejects the stage %j before touching refs', (stage, context) => {
        const path = repository(context)

        return Effect.gen(function* () {
            const state = yield* RunState
            const saved = yield* Effect.flip(state.save('fix-widget', snapshot('running'), Option.none()))
            const loaded = yield* Effect.flip(state.load('fix-widget'))
            const listed = yield* Effect.flip(state.list)

            for (const error of [saved, loaded, listed]) {
                expect(error).toMatchObject({ _tag: 'run-state-error', operation: 'validate-stage' })
            }

            expect(references(path)).toBe('')
        }).pipe(Effect.provide(makeGitReferenceState(path, stage)))
    })
})
