import { describe, expect, it } from '@effect/vitest'
import { EventReporter, Quota } from '@loopfab/contracts'
import type { Agent, RunEvent, TurnReport } from '@loopfab/contracts'
import { Effect, Option } from 'effect'

import { runAgentTurn } from '../session.ts'

const USAGE = { input: 1200, cachedInput: 800, output: 300, reasoningOutput: 120 }

const eventsOf = (run: Effect.Effect<TurnReport, Quota>) =>
    Effect.gen(function* () {
        const events: RunEvent[] = []
        const agent: Agent['Service'] = {
            run: () => run,
            save: Effect.succeed(Option.none()),
            restore: () => Effect.void,
        }

        yield* runAgentTurn(agent, 'vm-1', 'prompt').pipe(
            Effect.provideService(EventReporter, (_source, event) => Effect.sync(() => void events.push(event))),
        )

        return events
    })

const ended = (run: Effect.Effect<TurnReport, Quota>) => Effect.map(eventsOf(run), (events) => events.at(-1))

describe('turn events', () => {
    it.effect('puts the prompt on turn.started', () =>
        Effect.gen(function* () {
            expect((yield* eventsOf(Effect.succeed({})))[0]).toEqual({
                type: 'turn.started',
                data: { prompt: 'prompt' },
            })
        }),
    )

    it.effect('puts the usage of a successful turn on turn.ended', () =>
        Effect.gen(function* () {
            expect(yield* ended(Effect.succeed({ usage: USAGE }))).toEqual({
                type: 'turn.ended',
                data: { outcome: 'succeeded', usage: USAGE, durationMs: 0 },
            })
        }),
    )

    it.effect('leaves usage off a turn that ends on quota', () =>
        Effect.gen(function* () {
            expect(yield* ended(Effect.fail(new Quota()))).toEqual({
                type: 'turn.ended',
                data: { outcome: 'quota', durationMs: 0 },
            })
        }),
    )
})
