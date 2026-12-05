import { describe, expect, it } from '@effect/vitest'
import { Cause, Deferred, Effect, Exit, Fiber, Result } from 'effect'

import { Agent, AgentError, Quota } from '../index.ts'
import { makeAgentFake } from '../testing.ts'

const request = (prompt: string) =>
    Effect.gen(function* () {
        const agent = yield* Agent

        return yield* agent.run(prompt).pipe(
            Effect.as('completed'),
            Effect.catchTag('quota', () => Effect.succeed('quota-reached')),
        )
    })

describe('Agent', () => {
    it.effect('lets consumers recover from quota without swallowing other failures', () =>
        Effect.gen(function* () {
            const prompts: string[] = []
            const layer = makeAgentFake((prompt) =>
                Effect.sync(() => {
                    prompts.push(prompt)
                }).pipe(Effect.andThen(() => Effect.fail(prompt === 'first' ? new Quota() : new AgentError()))),
            )
            const result = yield* Effect.gen(function* () {
                const first = yield* request('first')
                const second = yield* Effect.result(request('second'))
                expect(first).toBe('quota-reached')

                return second
            }).pipe(Effect.provide(layer))
            expect(prompts).toEqual(['first', 'second'])
            expect.assert(Result.isFailure(result))
            expect(result.failure._tag).toBe('agent-error')
        }),
    )

    it.effect('cancels the active turn and preserves interruption', () =>
        Effect.gen(function* () {
            const started = yield* Deferred.make<true>()
            let hasStopped = false
            const layer = makeAgentFake(() =>
                Effect.andThen(Deferred.succeed(started, true), Effect.never).pipe(
                    Effect.ensuring(
                        Effect.sync(() => {
                            hasStopped = true
                        }),
                    ),
                ),
            )
            const turn = yield* request('wait').pipe(Effect.provide(layer), Effect.forkChild)
            yield* Deferred.await(started)
            yield* Fiber.interrupt(turn)

            const exit = yield* Fiber.await(turn)
            expect(hasStopped).toBe(true)
            expect.assert(Exit.isFailure(exit))
            expect(Cause.hasInterruptsOnly(exit.cause)).toBe(true)
        }),
    )
})
