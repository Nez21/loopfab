import { describe, expect, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { Benchmarks } from '../benchmarks.ts'
import { makeBenchmarksFake } from '../testing.ts'

describe('benchmarks fake', () => {
    it.effect('reads appends back in order, and a suite without results as none', () =>
        Effect.gen(function* () {
            const benchmarks = yield* Benchmarks
            yield* benchmarks.append('fix-tasks', 's1')
            yield* benchmarks.append('fix-tasks', 's2')

            expect(yield* benchmarks.read('fix-tasks')).toEqual(Option.some(['s1', 's2']))
            expect(yield* benchmarks.read('other')).toEqual(Option.none())
        }).pipe(Effect.provide(makeBenchmarksFake())),
    )

    it.effect.each([
        ['an invalid work item ID', 'Fix_Widget', 's1'],
        ['an entry with a newline', 'fix-tasks', 'a\nb'],
    ] as const)('refuses %s', ([, id, entry]) =>
        Effect.gen(function* () {
            const benchmarks = yield* Benchmarks

            expect((yield* Effect.flip(benchmarks.append(id, entry)))._tag).toBe('benchmarks-error')
            expect(yield* benchmarks.read(id)).toEqual(Option.none())
        }).pipe(Effect.provide(makeBenchmarksFake())),
    )
})
