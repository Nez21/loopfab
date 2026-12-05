import { it } from '@effect/vitest'
import { AgentError, Quota } from '@loopfab/contracts'
import type { ExecEvent } from '@loopfab/sandbox'
import { Effect, Stream } from 'effect'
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
const outcome = (...events: ExecEvent[]) => readOutcome(Stream.fromIterable(events))

it.effect('frames split UTF-8 and records across stderr, CRLF, and EOF', () =>
    Effect.gen(function* () {
        const item = encoder.encode(`${JSON.stringify({ type: 'item.completed', item: { text: '雪' } })}\r\n`)
        const split = item.indexOf(233) + 1
        yield* outcome(
            stdout('{"type":"turn.started"}\n'),
            stdout(item.subarray(0, split)),
            stderr(quota),
            stdout(item.subarray(split)),
            stdout(completion.slice(0, 18)),
            stdout(completion.slice(18)),
            exit(0),
        )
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
