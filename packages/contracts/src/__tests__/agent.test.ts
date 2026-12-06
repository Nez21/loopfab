import { describe, expect, it } from '@effect/vitest'
import { Cause, Deferred, Effect, Exit, Fiber, Option, Result, Schema } from 'effect'

import { Agent, AgentError, Quota } from '../index.ts'
import type { AgentSession } from '../index.ts'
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
                }).pipe(
                    Effect.andThen(() =>
                        Effect.fail(prompt === 'first' ? new Quota() : new AgentError({ reason: 'exit', exitCode: 2 })),
                    ),
                ),
            )
            const result = yield* Effect.gen(function* () {
                const first = yield* request('first')
                const second = yield* Effect.result(request('second'))
                expect(first).toBe('quota-reached')

                return second
            }).pipe(Effect.provide(layer))
            expect(prompts).toEqual(['first', 'second'])
            expect.assert(Result.isFailure(result))
            expect(result.failure).toMatchObject({ _tag: 'agent-error', reason: 'exit', exitCode: 2 })
        }),
    )

    it('accepts only the provider-neutral reasons and an integer exit code', () => {
        const decode = Schema.decodeUnknownExit(AgentError)
        expect(Exit.isSuccess(decode({ _tag: 'agent-error', reason: 'timeout' }))).toBe(true)
        expect(Exit.isSuccess(decode({ _tag: 'agent-error', reason: 'turn-failed', exitCode: 1 }))).toBe(true)
        expect(Exit.isFailure(decode({ _tag: 'agent-error', reason: 'codex-crashed' }))).toBe(true)
        expect(Exit.isFailure(decode({ _tag: 'agent-error', reason: 'exit', exitCode: 1.5 }))).toBe(true)
    })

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

    it.effect('passes sessions through the fake without exposing a default conversation', () =>
        Effect.gen(function* () {
            const restored: AgentSession[] = []
            const session: AgentSession = { files: new Map([['state.json', new Uint8Array([1, 2])]]) }
            const plain = yield* Agent.pipe(Effect.provide(makeAgentFake(() => Effect.void)))
            expect(Option.isNone(yield* plain.save)).toBe(true)
            yield* plain.restore(session)

            const scripted = yield* Agent.pipe(
                Effect.provide(
                    makeAgentFake(() => Effect.void, {
                        save: Effect.succeed(Option.some(session)),
                        restore: (value) =>
                            Effect.sync(() => {
                                restored.push(value)
                            }),
                    }),
                ),
            )
            yield* scripted.restore(session)
            expect(restored).toEqual([session])
            expect(yield* scripted.save).toEqual(Option.some(session))
        }),
    )
})
