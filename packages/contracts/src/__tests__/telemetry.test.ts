import { describe, expect, it } from '@effect/vitest'
import { Effect, Option } from 'effect'
import { TestClock } from 'effect/testing'

import { Telemetry } from '../telemetry.ts'
import { makeTelemetryFake } from '../testing.ts'

describe('telemetry fake', () => {
    it.effect('reads appends back in order', () =>
        Effect.gen(function* () {
            const telemetry = yield* Telemetry
            yield* telemetry.append('fix-widget', 'e1')
            yield* telemetry.append('fix-widget', 'e2')

            expect(yield* telemetry.read('fix-widget')).toEqual(Option.some(['e1', 'e2']))
        }).pipe(Effect.provide(makeTelemetryFake())),
    )

    it.effect('reads a work item without a log as none', () =>
        Effect.gen(function* () {
            expect(yield* (yield* Telemetry).read('fix-widget')).toEqual(Option.none())
        }).pipe(Effect.provide(makeTelemetryFake())),
    )

    it.effect('lists each log with its latest append time', () =>
        Effect.gen(function* () {
            const telemetry = yield* Telemetry
            yield* telemetry.append('a', 'e1')
            yield* TestClock.adjust(1000)
            yield* telemetry.append('b', 'e1')
            yield* TestClock.adjust(1000)
            yield* telemetry.append('a', 'e2')

            expect(yield* telemetry.list).toEqual([
                { id: 'a', appendedAt: 2000 },
                { id: 'b', appendedAt: 1000 },
            ])
        }).pipe(Effect.provide(makeTelemetryFake())),
    )

    it.effect.each([
        ['an invalid work item ID', 'Fix_Widget', 'e1'],
        ['an entry with a newline', 'fix-widget', 'a\nb'],
    ] as const)('refuses %s', ([, id, entry]) =>
        Effect.gen(function* () {
            const telemetry = yield* Telemetry
            const error = yield* Effect.flip(telemetry.append(id, entry))

            expect(error._tag).toBe('telemetry-error')
            expect(yield* telemetry.list).toEqual([])
        }).pipe(Effect.provide(makeTelemetryFake())),
    )
})
