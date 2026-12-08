import { expect, it } from '@effect/vitest'
import { Deferred, Effect, Exit, Fiber } from 'effect'

import { EventReporter, reportOperation } from '../events.ts'
import type { RunEvent } from '../events.ts'

it.effect('reports an interrupted end even when the start reporter is still running', () =>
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
                Effect.sync(() => void events.push(event)).pipe(
                    Effect.andThen(
                        event.type === 'turn.started'
                            ? Deferred.done(visible, Exit.void).pipe(Effect.andThen(Effect.never))
                            : Effect.void,
                    ),
                ),
            ),
            Effect.forkChild,
        )
        yield* Deferred.await(visible)
        yield* Fiber.interrupt(fiber)
        expect(events).toEqual([
            { type: 'turn.started', data: {} },
            { type: 'turn.ended', data: { outcome: 'interrupted' } },
        ])
    }),
)
