import { expect, it } from '@effect/vitest'
import { EventReporter, RunState } from '@loopfab/contracts'
import type { RunEvent } from '@loopfab/contracts'
import { makeRunStateFake } from '@loopfab/contracts/testing'
import { Effect, Option } from 'effect'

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
