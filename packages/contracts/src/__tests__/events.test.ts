import { expect, it } from '@effect/vitest'
import { Deferred, Effect, Exit, Fiber } from 'effect'

import { EventReporter, reportOperation } from '../events.ts'
import type { RunEvent } from '../events.ts'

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
