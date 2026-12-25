import { expect, it } from '@effect/vitest'
import { Deferred, Effect, Exit, Fiber } from 'effect'
import { TestClock } from 'effect/testing'

import { EventReporter, reportOperation } from '../events.ts'
import type { RunEvent } from '../events.ts'

it.effect('reports an interrupted end after delivering the start', () =>
    Effect.gen(function* () {
        const running = yield* Deferred.make<void>()
        const events: RunEvent[] = []
        const fiber = yield* reportOperation(
            Deferred.done(running, Exit.void).pipe(Effect.andThen(Effect.never)),
            { type: 'turn.started', data: {} },
            (data) => ({ type: 'turn.ended', data }),
            () => ({ outcome: 'succeeded' }),
        ).pipe(
            Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
            Effect.forkChild,
        )

        yield* Deferred.await(running)
        yield* Fiber.interrupt(fiber)
        expect(events).toEqual([
            { type: 'turn.started', data: {} },
            { type: 'turn.ended', data: { outcome: 'interrupted', durationMs: 0 } },
        ])
    }),
)

it.effect('omits the end when the start is interrupted before delivery', () =>
    Effect.gen(function* () {
        const visible = yield* Deferred.make<void>()
        const events: RunEvent[] = []
        const operation = reportOperation(
            Effect.die('operation ran before the start reporter returned'),
            { type: 'turn.started', data: {} },
            (data) => ({ type: 'turn.ended', data }),
            () => ({ outcome: 'succeeded' }),
        )
        const fiber = yield* operation.pipe(
            Effect.provideService(EventReporter, (_, event) =>
                event.type === 'turn.started'
                    ? Deferred.done(visible, Exit.void).pipe(Effect.andThen(Effect.never))
                    : Effect.sync(() => void events.push(event)),
            ),
            Effect.forkChild,
        )
        yield* Deferred.await(visible)
        yield* Fiber.interrupt(fiber)
        expect(events).toEqual([])
    }),
)

it.effect.each([
    ['a success', Effect.void, { outcome: 'succeeded', durationMs: 4200 }],
    ['a failure', Effect.fail('broken'), { outcome: 'failed', durationMs: 4200 }],
] as const)('measures the duration of %s', ([, end, data]) =>
    Effect.gen(function* () {
        const events: RunEvent[] = []
        const fiber = yield* reportOperation(
            Effect.sleep(4200).pipe(Effect.andThen(end)),
            { type: 'turn.started', data: {} },
            (data) => ({ type: 'turn.ended', data }),
            () => ({ outcome: 'succeeded' }),
        ).pipe(
            Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
            Effect.forkChild,
        )

        yield* TestClock.adjust(4200)
        yield* Fiber.await(fiber)
        expect(events.at(-1)).toEqual({ type: 'turn.ended', data })
    }),
)

it.effect('measures the duration of an interrupted operation', () =>
    Effect.gen(function* () {
        const events: RunEvent[] = []
        const fiber = yield* reportOperation(
            Effect.never,
            { type: 'check.started', data: { name: 'lint' } },
            (data) => ({ type: 'check.ended', data: { ...data, name: 'lint' } }),
            () => ({ outcome: 'passed' }),
        ).pipe(
            Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
            Effect.forkChild,
        )

        yield* TestClock.adjust(1500)
        yield* Fiber.interrupt(fiber)
        expect(events.at(-1)).toEqual({
            type: 'check.ended',
            data: { outcome: 'interrupted', durationMs: 1500, name: 'lint' },
        })
    }),
)
