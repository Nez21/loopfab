import { describe, expect, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { Scores } from '../scores.ts'
import { makeScoresFake } from '../testing.ts'

describe('scores fake', () => {
    it.effect('reads appends back in order, and a work item without scores as none', () =>
        Effect.gen(function* () {
            const scores = yield* Scores
            yield* scores.append('fix-widget', 's1')
            yield* scores.append('fix-widget', 's2')

            expect(yield* scores.read('fix-widget')).toEqual(Option.some(['s1', 's2']))
            expect(yield* scores.read('other')).toEqual(Option.none())
        }).pipe(Effect.provide(makeScoresFake())),
    )

    it.effect.each([
        ['an invalid work item ID', 'Fix_Widget', 's1'],
        ['an entry with a newline', 'fix-widget', 'a\nb'],
    ] as const)('refuses %s', ([, id, entry]) =>
        Effect.gen(function* () {
            const scores = yield* Scores

            expect((yield* Effect.flip(scores.append(id, entry)))._tag).toBe('scores-error')
            expect(yield* scores.read(id)).toEqual(Option.none())
        }).pipe(Effect.provide(makeScoresFake())),
    )
})
