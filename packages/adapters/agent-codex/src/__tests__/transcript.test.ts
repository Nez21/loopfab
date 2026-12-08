import { expect, it } from '@effect/vitest'
import { Agent } from '@loopfab/contracts'
import type { TranscriptItem } from '@loopfab/contracts'
import type { ExecEvent, Vm } from '@loopfab/sandbox'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Deferred, Effect, Exit, Fiber, Logger, Stream } from 'effect'
import { TestClock } from 'effect/testing'

import { makeCodexAgent } from '../index.ts'

const options = {
    baseUrl: 'https://gateway.example/v1',
    model: 'fixture-model',
    secretEnv: 'GATEWAY_KEY',
    timeoutMs: 100,
}
const completion: ExecEvent = {
    _tag: 'Stdout',
    data: new TextEncoder().encode(
        '{"type":"turn.completed","usage":{"input_tokens":4,"cached_input_tokens":0,"output_tokens":2,"reasoning_output_tokens":0}}\n',
    ),
}

const setup = Effect.fnUntraced(function* (open: Vm['execStreamWithStdin']) {
    const fake = makeSandboxFake()
    const vm = yield* fake.service.create({ label: 'codex-test', image: 'fixture:latest', allowUnpinned: true })
    const layer = makeCodexAgent({ ...vm, execStreamWithStdin: open }, options)
    const agent = yield* Agent.pipe(Effect.provide(layer))

    return agent
})

const stdout = (text: string): ExecEvent => ({ _tag: 'Stdout', data: new TextEncoder().encode(text) })
const item = (type: string, fields: object) => JSON.stringify({ type, item: fields }) + '\n'

it.effect('delivers only supported transcript items before exit', () =>
    Effect.gen(function* () {
        const delivered = yield* Deferred.make<void>()
        const finish = yield* Deferred.make<void>()
        const seen: TranscriptItem[] = []
        const command = { type: 'command_execution', id: 'item_2', command: 'printf hello' }
        const result = item('item.completed', { ...command, aggregated_output: 'hello\n', exit_code: 0 })
        const split = result.indexOf('hello', result.indexOf('aggregated_output')) + 2
        const agent = yield* setup(() =>
            Effect.succeed({
                events: Stream.make(
                    stdout(item('item.completed', { type: 'agent_message', id: 'item_0', text: 'Working' })),
                    stdout(item('item.completed', { type: 'reasoning', id: 'item_1', text: 'private' })),
                    stdout(item('item.started', command) + result.slice(0, split)),
                    { _tag: 'Stderr', data: new TextEncoder().encode('ignored') } satisfies ExecEvent,
                    stdout(result.slice(split)),
                ).pipe(
                    Stream.concat(
                        Stream.unwrap(
                            Deferred.await(finish).pipe(
                                Effect.as(Stream.make(completion, { _tag: 'Exit', code: 0 } satisfies ExecEvent)),
                            ),
                        ),
                    ),
                ),
                write: () => Effect.void,
                closeStdin: Effect.void,
            }),
        )
        const turn = yield* agent
            .run('fixture', (event) =>
                Effect.sync(() => void seen.push(event)).pipe(
                    Effect.andThen(
                        event.type === 'agent.command.ended' ? Deferred.done(delivered, Exit.void) : Effect.void,
                    ),
                    Effect.asVoid,
                ),
            )
            .pipe(Effect.forkChild)

        yield* Deferred.await(delivered)
        expect(seen).toEqual([
            { type: 'agent.message', data: { itemId: 'item_0', text: 'Working' } },
            { type: 'agent.command.started', data: { itemId: 'item_2', command: 'printf hello' } },
            {
                type: 'agent.command.ended',
                data: { itemId: 'item_2', command: 'printf hello', output: 'hello\n', exitCode: 0 },
            },
        ])
        yield* Deferred.done(finish, Exit.void)
        yield* Fiber.join(turn)
    }),
)

it.effect('keeps sink time out of the guest deadline and counts overflow', () =>
    Effect.gen(function* () {
        const started = yield* Deferred.make<void>()
        const consume = yield* Deferred.make<void>()
        const finished = yield* Deferred.make<void>()
        const warnings: unknown[] = []
        const burst = Array.from({ length: 40 }, (_, id) =>
            item('item.completed', { type: 'agent_message', id: String(id), text: 'working' }),
        )
        const agent = yield* setup(() =>
            Effect.succeed({
                events: Stream.make(stdout(burst[0]!)).pipe(
                    Stream.concat(
                        Stream.unwrap(
                            Deferred.await(started).pipe(
                                Effect.as(
                                    Stream.make(stdout(burst.slice(1).join('')), completion, {
                                        _tag: 'Exit',
                                        code: 0,
                                    } satisfies ExecEvent),
                                ),
                            ),
                        ),
                    ),
                    Stream.ensuring(Deferred.done(finished, Exit.void)),
                ),
                write: () => Effect.void,
                closeStdin: Effect.void,
            }),
        )
        const turn = yield* agent
            .run('fixture', () => Deferred.done(started, Exit.void).pipe(Effect.andThen(Deferred.await(consume))))
            .pipe(
                Effect.provide(
                    Logger.layer([
                        Logger.make(({ message }) => {
                            warnings.push(message)
                        }),
                    ]),
                ),
                Effect.forkChild,
            )

        yield* Deferred.await(started)
        yield* TestClock.adjust(200)
        expect(yield* Deferred.isDone(finished)).toBe(true)
        yield* Deferred.done(consume, Exit.void)
        yield* Fiber.join(turn)
        expect(warnings.flat()).toContain('Dropped 7 Codex transcript events')
    }),
)
