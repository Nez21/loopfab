import { it } from '@effect/vitest'
import { AgentError, Quota } from '@loopfab/contracts'
import type { ExecEvent } from '@loopfab/sandbox'
import { Effect, Exit, Stream } from 'effect'
import { expect } from 'vitest'

import { readOutcome } from '../outcome.ts'

const encoder = new TextEncoder()
const stdout = (data: Uint8Array | string): ExecEvent => ({
    _tag: 'Stdout',
    data: typeof data === 'string' ? encoder.encode(data) : data,
})
const stderr = (data: string): ExecEvent => ({ _tag: 'Stderr', data: encoder.encode(data) })
const exit = (code: number): ExecEvent => ({ _tag: 'Exit', code })
const completion =
    '{"type":"turn.completed","usage":{"input_tokens":23834,"cached_input_tokens":22272,"cache_write_input_tokens":0,"output_tokens":67,"reasoning_output_tokens":0}}'
const quota = 'exceeded retry limit, last status: 429 Too Many Requests'
const failed = (message: string) => JSON.stringify({ type: 'turn.failed', error: { message } })
const outcome = (...events: ExecEvent[]) => readOutcome(Stream.fromIterable(events), undefined, () => Effect.void)
const THREAD = '01a2475a-ee62-73c1-ae77-9f3c99bea006'
const OTHER = '01a2475a-ee62-73c1-ae77-9f3c99bea007'
const started = (id: string) => `${JSON.stringify({ type: 'thread.started', thread_id: id })}\n`
const threadOf = (expected: string | undefined, ...events: ExecEvent[]) =>
    Effect.gen(function* () {
        const seen: string[] = []
        const exit = yield* Effect.exit(
            readOutcome(Stream.fromIterable(events), expected, (id) => Effect.sync(() => void seen.push(id))),
        )

        return { seen, exit }
    })

it.effect('frames split UTF-8 and records across stderr, CRLF, and EOF', () =>
    Effect.gen(function* () {
        const item = encoder.encode(`${JSON.stringify({ type: 'item.completed', item: { text: '雪' } })}\r\n`)
        const split = item.indexOf(233) + 1
        const report = yield* outcome(
            stdout('{"type":"turn.started"}\n'),
            stdout(item.subarray(0, split)),
            stderr(quota),
            stdout(item.subarray(split)),
            stdout(completion.slice(0, 18)),
            stdout(completion.slice(18)),
            exit(0),
        )
        expect(report).toEqual({
            usage: { input: 23_834, cachedInput: 22_272, cacheWriteInput: 0, output: 67, reasoningOutput: 0 },
        })
    }),
)

it.effect('returns the usage of a completion without a cache-write count', () =>
    Effect.gen(function* () {
        const report = yield* outcome(
            stdout(
                `${JSON.stringify({
                    type: 'turn.completed',
                    usage: {
                        input_tokens: 1200,
                        cached_input_tokens: 800,
                        output_tokens: 300,
                        reasoning_output_tokens: 120,
                    },
                })}\n`,
            ),
            exit(0),
        )
        expect(report).toEqual({ usage: { input: 1200, cachedInput: 800, output: 300, reasoningOutput: 120 } })
    }),
)

it.effect('classifies only the recorded terminal 429 with a nonzero exit', () =>
    Effect.gen(function* () {
        const warning = JSON.stringify({ type: 'error', message: quota })
        const transcript = `${warning}\n${failed(quota)}\n`
        expect(yield* Effect.flip(outcome(stdout(transcript), exit(1)))).toBeInstanceOf(Quota)
        expect(yield* Effect.flip(outcome(stdout(transcript), exit(0)))).toEqual(
            new AgentError({ reason: 'protocol', exitCode: 0 }),
        )
        expect(yield* Effect.flip(outcome(stdout(warning), exit(1)))).toEqual(
            new AgentError({ reason: 'exit', exitCode: 1 }),
        )
        expect(yield* Effect.flip(outcome(stdout(failed('request failed: [redacted]')), exit(1)))).toEqual(
            new AgentError({ reason: 'turn-failed', exitCode: 1 }),
        )
        yield* outcome(stdout(`${warning}\n${completion}\n`), exit(0))
    }),
)

it.effect.each([
    ['exit zero without a terminal', [exit(0)], new AgentError({ reason: 'protocol', exitCode: 0 })],
    ['completion without exit', [stdout(completion)], new AgentError({ reason: 'protocol' })],
    ['completion with nonzero exit', [stdout(completion), exit(1)], new AgentError({ reason: 'exit', exitCode: 1 })],
    [
        'conflicting terminals',
        [stdout(`${completion}\n${failed(quota)}`), exit(1)],
        new AgentError({ reason: 'protocol' }),
    ],
    ['two exits', [stdout(completion), exit(0), exit(0)], new AgentError({ reason: 'protocol' })],
    ['invalid JSON', [stdout(' {broken\n'), exit(0)], new AgentError({ reason: 'protocol' })],
    ['invalid UTF-8', [stdout(Uint8Array.of(255)), exit(0)], new AgentError({ reason: 'protocol' })],
    ['invalid event envelope', [stdout('[]\n'), exit(0)], new AgentError({ reason: 'protocol' })],
    [
        'invalid terminal usage',
        [stdout('{"type":"turn.completed","usage":{}}'), exit(0)],
        new AgentError({ reason: 'protocol' }),
    ],
    [
        'invalid terminal error',
        [stdout('{"type":"turn.failed","error":{"message":429}}'), exit(1)],
        new AgentError({ reason: 'protocol' }),
    ],
    [
        'oversized complete record',
        [stdout(`${' '.repeat(1024 * 1024)}${completion}\n`), exit(0)],
        new AgentError({ reason: 'protocol' }),
    ],
    [
        'oversized split record',
        [stdout(' '.repeat(1024 * 1024)), stdout(completion), exit(0)],
        new AgentError({ reason: 'protocol' }),
    ],
] satisfies readonly (readonly [string, ExecEvent[], AgentError])[])('rejects %s', ([, events, error]) =>
    Effect.gen(function* () {
        expect(yield* Effect.flip(outcome(...events))).toEqual(error)
    }),
)

it.effect('records the thread even when the turn fails', () =>
    Effect.gen(function* () {
        const passed = yield* threadOf(undefined, stdout(started(THREAD)), stdout(`${completion}\n`), exit(0))
        expect(passed.seen).toEqual([THREAD])
        expect(passed.exit._tag).toBe('Success')

        const failedTurn = yield* threadOf(undefined, stdout(started(THREAD)), stdout(`${failed('boom')}\n`), exit(1))
        expect(failedTurn.seen).toEqual([THREAD])
        expect(failedTurn.exit._tag).toBe('Failure')
    }),
)

it.effect('accepts a resumed turn with the same or no thread event', () =>
    Effect.gen(function* () {
        const same = yield* threadOf(THREAD, stdout(started(THREAD)), stdout(`${completion}\n`), exit(0))
        expect(same.exit._tag).toBe('Success')

        const silent = yield* threadOf(THREAD, stdout(`${completion}\n`), exit(0))
        expect(silent.exit._tag).toBe('Success')
        expect(silent.seen).toEqual([])
    }),
)

it.effect.each([
    ['another thread on resume', THREAD, [started(OTHER)]],
    ['a second thread event', undefined, [started(THREAD), started(THREAD)]],
    ['a thread id that is not a UUID', undefined, [started('../../etc')]],
] as const)('rejects %s as a protocol failure', ([, expected, lines]) =>
    Effect.gen(function* () {
        const result = yield* threadOf(expected, stdout(lines.join('')), stdout(`${completion}\n`), exit(0))
        expect(result.exit).toEqual(Exit.fail(new AgentError({ reason: 'protocol' })))
    }),
)

const waiting =
    '{"type":"error","message":"Reconnecting... waiting for network (Connection failed: error sending request)"}\n'

it.effect('fails with a network error when Codex keeps waiting for the network', () =>
    Effect.gen(function* () {
        expect(yield* Effect.flip(outcome(stdout(waiting.repeat(3))))).toEqual(new AgentError({ reason: 'network' }))
        yield* outcome(stdout(`${waiting}${waiting}${completion}\n`), exit(0))
        yield* outcome(stdout(`${waiting}${waiting}${started(THREAD)}${waiting}${completion}\n`), exit(0))
    }),
)
