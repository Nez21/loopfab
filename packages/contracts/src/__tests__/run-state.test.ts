import { describe, expect, it } from '@effect/vitest'
import { Effect, Option, Result } from 'effect'

import { RunState, isRunFilePath } from '../index.ts'
import { makeRunStateFake } from '../testing.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const snapshot = (status: 'running' | 'paused' | 'finished', files: Record<string, string> = {}) => ({
    status,
    checkpoint: Option.none<string>(),
    files: new Map(Object.entries(files).map(([path, text]) => [path, bytes(text)])),
})

describe('RunState fake', () => {
    it.effect('creates, loads and updates a run', () =>
        Effect.gen(function* () {
            const state = yield* RunState
            expect(Option.isNone(yield* state.load('fix-widget'))).toBe(true)
            const first = yield* state.save('fix-widget', snapshot('running', { 'progress.json': '{}' }), Option.none())
            const second = yield* state.save('fix-widget', snapshot('paused'), Option.some(first))
            const loaded = yield* state.load('fix-widget')
            expect.assert(Option.isSome(loaded))
            expect(loaded.value).toMatchObject({ id: 'fix-widget', revision: second, status: 'paused' })
            expect(loaded.value.files.size).toBe(0)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('rejects stale and duplicate saves', () =>
        Effect.gen(function* () {
            const state = yield* RunState
            const first = yield* state.save('fix-widget', snapshot('running'), Option.none())
            yield* state.save('fix-widget', snapshot('paused'), Option.some(first))
            const stale = yield* Effect.result(state.save('fix-widget', snapshot('finished'), Option.some(first)))
            const duplicate = yield* Effect.result(state.save('fix-widget', snapshot('running'), Option.none()))
            expect.assert(Result.isFailure(stale) && Result.isFailure(duplicate))
            expect(stale.failure).toMatchObject({ _tag: 'run-conflict', id: 'fix-widget' })
            expect(duplicate.failure._tag).toBe('run-conflict')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('lists runs with their status', () =>
        Effect.gen(function* () {
            const state = yield* RunState
            yield* state.save('b', snapshot('finished'), Option.none())
            yield* state.save('a', snapshot('paused'), Option.none())
            const runs = yield* state.list
            expect(runs.map(({ id, status }) => [id, status])).toEqual([
                ['a', 'paused'],
                ['b', 'finished'],
            ])
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('rejects invalid ids and file paths', () =>
        Effect.gen(function* () {
            const state = yield* RunState
            const id = yield* Effect.result(state.save('Not An Id', snapshot('running'), Option.none()))
            const path = yield* Effect.result(state.save('a', snapshot('running', { '../x': '' }), Option.none()))
            expect.assert(Result.isFailure(id) && Result.isFailure(path))
            expect(id.failure._tag).toBe('run-state-error')
            expect(path.failure._tag).toBe('run-state-error')
            expect(yield* state.list).toEqual([])
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})

describe('isRunFilePath', () => {
    it.each(['progress.json', 'session/a/b.jsonl', 'check-1.stdout', '.hidden'])('accepts %s', (path) => {
        expect(isRunFilePath(path)).toBe(true)
    })

    it.each(['', '/abs', 'a//b', './a', 'a/../b', '..', 'a/', '.git/config', 'x/.GIT', 'nul\0'])(
        'rejects %j',
        (path) => {
            expect(isRunFilePath(path)).toBe(false)
        },
    )
})
