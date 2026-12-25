import { expect, it } from '@effect/vitest'
import { Agent, AgentError } from '@loopfab/contracts'
import type { TranscriptItem } from '@loopfab/contracts'
import type { ExecEvent, Vm } from '@loopfab/sandbox'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Deferred, Effect, Exit, Fiber, Stream } from 'effect'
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

const setup = Effect.fnUntraced(function* (open: Vm['execStreamWithStdin'], timeoutMs = options.timeoutMs) {
    const fake = makeSandboxFake()
    const vm = yield* fake.service.create({ label: 'codex-test', image: 'fixture:latest', allowUnpinned: true })
    const layer = makeCodexAgent({ ...vm, execStreamWithStdin: open }, { ...options, timeoutMs })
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

it.effect('backpressures a burst and delivers every result through a slow sink before the deadline', () =>
    Effect.gen(function* () {
        const started = yield* Deferred.make<void>()
        const consume = yield* Deferred.make<void>()
        const finished = yield* Deferred.make<void>()
        const readNext = yield* Deferred.make<void>()
        const seen: TranscriptItem[] = []
        const results = Array.from({ length: 100 }, (_, id) => ({
            itemId: String(id),
            command: 'printf hello',
            output: 'hello',
            exitCode: 0,
        }))
        const burst = results.map(({ itemId, command, output, exitCode }) =>
            item('item.completed', {
                type: 'command_execution',
                id: itemId,
                command,
                aggregated_output: output,
                exit_code: exitCode,
            }),
        )
        const agent = yield* setup(
            () =>
                Effect.succeed({
                    events: Stream.make(stdout(burst[0]!)).pipe(
                        Stream.concat(
                            Stream.unwrap(
                                Deferred.done(readNext, Exit.void).pipe(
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
            20_000,
        )
        const turn = yield* agent
            .run('fixture', (event) =>
                Deferred.done(started, Exit.void).pipe(
                    Effect.andThen(Deferred.await(consume)),
                    Effect.andThen(Effect.sleep(100)),
                    Effect.andThen(Effect.sync(() => void seen.push(event))),
                ),
            )
            .pipe(Effect.forkChild)

        yield* Deferred.await(started)
        yield* TestClock.adjust(200)
        expect(yield* Deferred.isDone(readNext)).toBe(false)
        expect(yield* Deferred.isDone(finished)).toBe(false)
        yield* Deferred.done(consume, Exit.void)
        yield* TestClock.adjust(10_000)
        yield* Fiber.join(turn)
        expect(seen).toEqual(results.map((data) => ({ type: 'agent.command.ended', data })))
    }),
)

it.effect.each([undefined, 7])('times out a stalled sink and preserves an available exit code (%s)', (exitCode) =>
    Effect.gen(function* () {
        const started = yield* Deferred.make<void>()
        const stopped = yield* Deferred.make<void>()
        const exited = yield* Deferred.make<number>()
        const message = stdout(item('item.completed', { type: 'agent_message', id: '1', text: 'working' }))
        const agent = yield* setup(() =>
            Effect.acquireRelease(
                Effect.succeed({
                    events: Stream.make(message).pipe(Stream.concat(Stream.never)),
                    awaitExit: Deferred.await(exited),
                    write: () => Effect.void,
                    closeStdin: Effect.void,
                }),
                () => Deferred.done(stopped, Exit.void),
            ),
        )
        const turn = yield* agent
            .run('fixture', () => Deferred.done(started, Exit.void).pipe(Effect.andThen(Effect.never)))
            .pipe(Effect.forkChild)
        yield* Deferred.await(started)

        if (exitCode !== undefined) {
            yield* Deferred.succeed(exited, exitCode)
        }

        yield* TestClock.adjust(options.timeoutMs - 1)
        expect(turn.pollUnsafe()).toBeUndefined()
        expect(yield* Deferred.isDone(stopped)).toBe(false)
        yield* TestClock.adjust(1)
        expect(yield* Fiber.await(turn)).toEqual(
            Exit.fail(
                new AgentError({
                    reason: 'timeout',
                    ...(exitCode !== undefined && { exitCode }),
                }),
            ),
        )
        expect(yield* Deferred.isDone(stopped)).toBe(true)
    }),
)

it.effect('stops the guest immediately when the transcript sink fails', () =>
    Effect.gen(function* () {
        const stopped = yield* Deferred.make<void>()
        const message = stdout(item('item.completed', { type: 'agent_message', id: '1', text: 'working' }))
        const agent = yield* setup(() =>
            Effect.acquireRelease(
                Effect.succeed({
                    events: Stream.make(message).pipe(Stream.concat(Stream.never)),
                    write: () => Effect.void,
                    closeStdin: Effect.void,
                }),
                () => Deferred.done(stopped, Exit.void),
            ),
        )

        expect(yield* Effect.exit(agent.run('fixture', () => Effect.die('sink failed')))).toEqual(
            Exit.die('sink failed'),
        )
        expect(yield* Deferred.isDone(stopped)).toBe(true)
    }),
)

it.effect('delivers finished file edits and leaves out started and unknown ones', () =>
    Effect.gen(function* () {
        const seen: TranscriptItem[] = []
        const changes = [
            { path: '/work/a.js', kind: 'add' },
            { path: '/work/b.js', kind: 'update' },
        ]
        const edit = (type: string, status: string, files: readonly object[] = changes) =>
            stdout(item(type, { type: 'file_change', id: status, changes: files, status }))
        const agent = yield* setup(() =>
            Effect.succeed({
                events: Stream.make(
                    edit('item.started', 'in_progress'),
                    edit('item.completed', 'completed'),
                    edit('item.completed', 'failed'),
                    edit('item.completed', 'completed', [{ path: '/work/c.js', kind: 'copy' }]),
                    completion,
                    { _tag: 'Exit', code: 0 } satisfies ExecEvent,
                ),
                write: () => Effect.void,
                closeStdin: Effect.void,
            }),
        )
        yield* agent.run('fixture', (event) => Effect.sync(() => void seen.push(event)))
        expect(seen).toEqual([
            { type: 'agent.files.changed', data: { itemId: 'completed', changes, outcome: 'applied' } },
            { type: 'agent.files.changed', data: { itemId: 'failed', changes, outcome: 'failed' } },
        ])
    }),
)

it.effect('keeps the valid command output or exit code when the other field is invalid', () =>
    Effect.gen(function* () {
        const command = { type: 'command_execution', id: '1', command: 'printf hello' }
        const seen: TranscriptItem[] = []
        const agent = yield* setup(() =>
            Effect.succeed({
                events: Stream.make(
                    stdout(item('item.completed', { ...command, aggregated_output: 'hello', exit_code: 'bad' })),
                    stdout(item('item.completed', { ...command, aggregated_output: false, exit_code: 3 })),
                    completion,
                    { _tag: 'Exit', code: 0 } satisfies ExecEvent,
                ),
                write: () => Effect.void,
                closeStdin: Effect.void,
            }),
        )
        yield* agent.run('fixture', (event) => Effect.sync(() => void seen.push(event)))
        expect(seen).toEqual([
            { type: 'agent.command.ended', data: { itemId: '1', command: 'printf hello', output: 'hello' } },
            { type: 'agent.command.ended', data: { itemId: '1', command: 'printf hello', exitCode: 3 } },
        ])
    }),
)
