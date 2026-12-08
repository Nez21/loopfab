import { expect, it } from '@effect/vitest'
import { EventReporter, RunState } from '@loopfab/contracts'
import type { RunEvent } from '@loopfab/contracts'
import { makeRunStateFake } from '@loopfab/contracts/testing'
import { Cause, Deferred, Effect, Fiber, Option } from 'effect'

import { makeRecordSaver } from '../record.ts'

it.effect('reports the committed revision and checkpoint only after a successful save', () => {
    const events: RunEvent[] = []

    return Effect.gen(function* () {
        const runs = yield* RunState
        const save = makeRecordSaver('widget', Option.none(), 'build')
        const stale = makeRecordSaver('widget', Option.none(), 'build')
        const checkpoint = Option.some('checkpoint')
        yield* save('paused', checkpoint, new Map())
        expect(yield* Effect.flip(stale('finished', Option.none(), new Map()))).toMatchObject({ operation: 'save-run' })
        const saved = Option.getOrThrow(yield* runs.load('widget'))
        expect(events).toEqual([
            {
                type: 'run.state.saved',
                data: {
                    ref: 'refs/loopfab/runs/feature-build-1/widget',
                    revision: saved.revision,
                    status: 'paused',
                    checkpointRef: 'refs/loopfab/checkpoints/feature-build-1/widget',
                    checkpointCommit: 'checkpoint',
                },
            },
        ])
    }).pipe(
        Effect.provideServiceEffect(
            RunState,
            Effect.map(RunState, (runs) => ({ ...runs, namespace: 'feature-build-1' })),
        ),
        Effect.provide(makeRunStateFake()),
        Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
    )
})

it.effect('can be interrupted during save preparation without reporting a committed revision', () =>
    Effect.gen(function* () {
        const runs = yield* RunState
        const events: RunEvent[] = []
        const save = makeRecordSaver('widget', Option.none(), 'build')
        const preparing = yield* Deferred.make<void>()
        const fiber = yield* save('finished', Option.none(), new Map()).pipe(
            Effect.updateService(RunState, (state) => ({
                ...state,
                save: (...args) =>
                    Deferred.succeed(preparing, void 0).pipe(
                        Effect.andThen(Effect.interruptible(Effect.never)),
                        Effect.andThen(state.save(...args)),
                    ),
            })),
            Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
            Effect.forkChild,
        )
        yield* Deferred.await(preparing)
        yield* Fiber.interrupt(fiber)
        const exit = yield* Fiber.await(fiber)
        expect(exit._tag === 'Failure' && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
        expect(yield* runs.load('widget')).toEqual(Option.none())
        expect(events).toEqual([])
    }).pipe(Effect.provide(makeRunStateFake())),
)

it.effect('reports a committed save when interrupted right after the write', () =>
    Effect.gen(function* () {
        const runs = yield* RunState
        const events: RunEvent[] = []
        const save = makeRecordSaver('widget', Option.none(), 'build')
        const committed = yield* Deferred.make<void>()
        const resume = yield* Deferred.make<void>()
        const fiber = yield* save('finished', Option.none(), new Map()).pipe(
            Effect.updateService(RunState, (state) => ({
                ...state,
                save: (...args) =>
                    Effect.uninterruptible(
                        state.save(...args).pipe(
                            Effect.tap(() => Deferred.succeed(committed, void 0)),
                            Effect.tap(() => Deferred.await(resume)),
                        ),
                    ),
            })),
            Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
            Effect.forkChild,
        )
        yield* Deferred.await(committed)
        const interrupted = yield* Effect.forkChild(Fiber.interrupt(fiber))
        yield* Effect.yieldNow
        yield* Deferred.succeed(resume, void 0)
        yield* Fiber.join(interrupted)
        const saved = Option.getOrThrow(yield* runs.load('widget'))
        expect(events).toEqual([
            {
                type: 'run.state.saved',
                data: { ref: 'refs/loopfab/runs/build/widget', revision: saved.revision, status: 'finished' },
            },
        ])
    }).pipe(Effect.provide(makeRunStateFake())),
)
