import { AgentError, Quota } from '@loopfab/contracts'
import type { ExecEvent } from '@loopfab/sandbox'
import { Effect, Option, Schema, Stream } from 'effect'

const MAX_RECORD_BYTES = 1024 * 1024
const QUOTA_MESSAGE = 'exceeded retry limit, last status: 429 Too Many Requests'
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))
const decodeEvent = Schema.decodeUnknownOption(Schema.Struct({ type: Schema.String }))
const decodeCompletion = Schema.decodeUnknownOption(
    Schema.Struct({
        usage: Schema.Struct({
            input_tokens: Schema.Int,
            cached_input_tokens: Schema.Int,
            cache_write_input_tokens: Schema.optionalKey(Schema.Int),
            output_tokens: Schema.Int,
            reasoning_output_tokens: Schema.Int,
        }),
    }),
)
const decodeThread = Schema.decodeUnknownOption(Schema.Struct({ thread_id: Schema.String.check(Schema.isUUID()) }))
const decodeFailure = Schema.decodeUnknownOption(Schema.Struct({ error: Schema.Struct({ message: Schema.String }) }))

type Terminal = 'completed' | 'failed' | 'quota'

class Outcome {
    private terminal: Terminal | undefined

    private exit: number | undefined

    private buffer = new Uint8Array(0)

    private pending = 0

    private readonly expected: string | undefined

    thread: string | undefined

    constructor(expected: string | undefined) {
        this.expected = expected
    }

    private record(bytes: Uint8Array): boolean {
        let text: string

        try {
            text = utf8.decode(bytes)
        } catch {
            return false
        }

        const json = decodeJson(text)

        if (Option.isNone(json)) {
            return false
        }

        const event = decodeEvent(json.value)

        if (Option.isNone(event)) {
            return false
        }

        switch (event.value.type) {
            case 'thread.started': {
                const started = decodeThread(json.value)

                if (this.thread !== undefined || Option.isNone(started)) {
                    return false
                }

                const thread = started.value.thread_id

                if (this.expected !== undefined && thread !== this.expected) {
                    return false
                }

                this.thread = thread

                return true
            }

            case 'turn.completed': {
                if (this.terminal !== undefined || Option.isNone(decodeCompletion(json.value))) {
                    return false
                }

                this.terminal = 'completed'

                return true
            }

            case 'turn.failed': {
                const failure = decodeFailure(json.value)

                if (this.terminal !== undefined || Option.isNone(failure)) {
                    return false
                }

                this.terminal = failure.value.error.message === QUOTA_MESSAGE ? 'quota' : 'failed'

                return true
            }

            default: {
                return true
            }
        }
    }

    private append(bytes: Uint8Array): boolean {
        const size = this.pending + bytes.length

        if (size > MAX_RECORD_BYTES) {
            return false
        }

        if (size > this.buffer.length) {
            const grown = new Uint8Array(Math.min(MAX_RECORD_BYTES, Math.max(size, this.buffer.length * 2)))
            grown.set(this.buffer.subarray(0, this.pending))
            this.buffer = grown
        }

        this.buffer.set(bytes, this.pending)
        this.pending = size

        return true
    }

    private stdout(bytes: Uint8Array): boolean {
        let start = 0

        for (;;) {
            const newline = bytes.indexOf(10, start)

            if (newline === -1) {
                return start === bytes.length || this.append(bytes.subarray(start))
            }

            const line = bytes.subarray(start, newline)

            if (this.pending === 0) {
                if (line.length > MAX_RECORD_BYTES || !this.record(line)) {
                    return false
                }
            } else {
                if (!this.append(line) || !this.record(this.buffer.subarray(0, this.pending))) {
                    return false
                }

                this.pending = 0
            }

            start = newline + 1
        }
    }

    push(event: ExecEvent): boolean {
        if (this.exit !== undefined) {
            return false
        }

        switch (event._tag) {
            case 'Stdout': {
                return this.stdout(event.data)
            }

            case 'Stderr': {
                return true
            }

            case 'Exit': {
                this.exit = event.code

                return this.pending === 0 || this.record(this.buffer.subarray(0, this.pending))
            }
        }
    }

    finish(): Effect.Effect<void, Quota | AgentError> {
        const exitCode = this.exit

        if (exitCode === undefined) {
            return Effect.fail(new AgentError({ reason: 'protocol' }))
        }

        if (exitCode === 0) {
            return this.terminal === 'completed'
                ? Effect.void
                : Effect.fail(new AgentError({ reason: 'protocol', exitCode }))
        }

        switch (this.terminal) {
            case 'quota': {
                return Effect.fail(new Quota())
            }

            case 'failed': {
                return Effect.fail(new AgentError({ reason: 'turn-failed', exitCode }))
            }

            default: {
                return Effect.fail(new AgentError({ reason: 'exit', exitCode }))
            }
        }
    }
}

export const readOutcome = <E>(
    events: Stream.Stream<ExecEvent, E>,
    expected: string | undefined,
    record: (thread: string) => Effect.Effect<void>,
): Effect.Effect<void, E | AgentError | Quota> => {
    const outcome = new Outcome(expected)

    return Effect.gen(function* () {
        yield* Stream.runForEach(events, (event) =>
            outcome.push(event) ? Effect.void : Effect.fail(new AgentError({ reason: 'protocol' })),
        )
        yield* outcome.finish()
    }).pipe(
        Effect.ensuring(Effect.suspend(() => (outcome.thread === undefined ? Effect.void : record(outcome.thread)))),
    )
}
