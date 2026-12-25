import { describe, expect, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { makeTranscriptsFake } from '../testing.ts'
import { Transcripts } from '../transcripts.ts'

describe('transcripts fake', () => {
    it.effect('numbers transcripts from 1 in the order they were added', () =>
        Effect.gen(function* () {
            const transcripts = yield* Transcripts
            yield* transcripts.add('fix-widget', 't1')
            yield* transcripts.add('fix-widget', 't2')

            expect(yield* transcripts.list('fix-widget')).toEqual([1, 2])
            expect(yield* transcripts.read('fix-widget', 2)).toEqual(Option.some('t2'))
            expect(yield* transcripts.read('fix-widget', 3)).toEqual(Option.none())
            expect(yield* transcripts.list('other')).toEqual([])
        }).pipe(Effect.provide(makeTranscriptsFake())),
    )

    it.effect('refuses an invalid work item ID', () =>
        Effect.gen(function* () {
            const error = yield* Effect.flip((yield* Transcripts).add('Fix_Widget', 't1'))

            expect(error._tag).toBe('transcript-error')
        }).pipe(Effect.provide(makeTranscriptsFake())),
    )
})
