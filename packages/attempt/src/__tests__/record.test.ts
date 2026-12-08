import { expect, it } from '@effect/vitest'
import { EventReporter, RunState } from '@loopfab/contracts'
import type { RunEvent } from '@loopfab/contracts'
import { makeRunStateFake } from '@loopfab/contracts/testing'
import { Cause, Effect, Fiber, Option } from 'effect'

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

it.effect('reports a successful save when interrupted immediately after the write', () =>
    Effect.gen(function* () {
        const runs = yield* RunState
        const events: RunEvent[] = []
        const save = makeRecordSaver('widget', Option.none(), 'build')
        const fiber = yield* save('finished', Option.none(), new Map()).pipe(
            Effect.updateService(RunState, (state) => ({
                ...state,
                save: (...args) =>
                    state
                        .save(...args)
                        .pipe(
                            Effect.tap(() => Effect.withFiber((fiber) => Effect.sync(() => fiber.interruptUnsafe()))),
                        ),
            })),
            Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
            Effect.forkChild,
        )
        const exit = yield* Fiber.await(fiber)
        const saved = Option.getOrThrow(yield* runs.load('widget'))
        expect(exit._tag === 'Failure' && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
        expect(events).toEqual([
            {
                type: 'run.state.saved',
                data: { ref: 'refs/loopfab/runs/build/widget', revision: saved.revision, status: 'finished' },
            },
        ])
    }).pipe(Effect.provide(makeRunStateFake())),
)
