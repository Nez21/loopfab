import { AgentError, Quota } from '@loopfab/contracts'
import type { TokenUsage, TranscriptSink, TurnReport } from '@loopfab/contracts'
import type { ExecEvent } from '@loopfab/sandbox'
import { Effect, Option, Schema, Stream } from 'effect'

const MAX_RECORD_BYTES = 1024 * 1024
const QUOTA_MESSAGE = 'exceeded retry limit, last status: 429 Too Many Requests'
const NETWORK_WAIT = 'Reconnecting... waiting for network'
const NETWORK_WAIT_LIMIT = 3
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
const decodeError = Schema.decodeUnknownOption(Schema.Struct({ message: Schema.String }))

const decodeMessage = Schema.decodeUnknownOption(
    Schema.Struct({
        item: Schema.Struct({ type: Schema.Literal('agent_message'), id: Schema.String, text: Schema.String }),
    }),
)
const decodeCommand = Schema.decodeUnknownOption(
    Schema.Struct({
        item: Schema.Struct({
            type: Schema.Literal('command_execution'),
            id: Schema.String,
            command: Schema.String,
        }),
    }),
)
const decodeCommandOutput = Schema.decodeUnknownOption(
    Schema.Struct({ item: Schema.Struct({ aggregated_output: Schema.String }) }),
)
const decodeCommandExit = Schema.decodeUnknownOption(Schema.Struct({ item: Schema.Struct({ exit_code: Schema.Int }) }))
const decodeFileChange = Schema.decodeUnknownOption(
    Schema.Struct({
        item: Schema.Struct({
            type: Schema.Literal('file_change'),
            id: Schema.String,
            changes: Schema.Array(
                Schema.Struct({ path: Schema.String, kind: Schema.Literals(['add', 'update', 'delete']) }),
            ),
            status: Schema.Literals(['completed', 'failed']),
        }),
    }),
)

const reportItem = (sink: TranscriptSink, type: string, json: unknown) => {
    if (type === 'item.completed') {
        const message = decodeMessage(json)

        if (Option.isSome(message)) {
            const { id, text } = message.value.item

            return sink({ type: 'agent.message', data: { itemId: id, text } })
        }

        const edit = decodeFileChange(json)

        if (Option.isSome(edit)) {
            const { id, changes, status } = edit.value.item

            return sink({
                type: 'agent.files.changed',
                data: { itemId: id, changes, outcome: status === 'completed' ? 'applied' : 'failed' },
            })
        }
    }

    if (type !== 'item.started' && type !== 'item.completed') {
        return Effect.void
    }

    const item = decodeCommand(json)

    if (Option.isNone(item)) {
        return Effect.void
    }

    const { id, command } = item.value.item

    if (type === 'item.started') {
        return sink({ type: 'agent.command.started', data: { itemId: id, command } })
    }

    const output = Option.getOrUndefined(decodeCommandOutput(json))?.item.aggregated_output
    const exitCode = Option.getOrUndefined(decodeCommandExit(json))?.item.exit_code

    return sink({
        type: 'agent.command.ended',
        data: {
            itemId: id,
            command,
            ...(output !== undefined && { output }),
            ...(exitCode !== undefined && { exitCode }),
        },
    })
}

type Terminal = 'completed' | 'failed' | 'quota'

class Outcome {
    private terminal: Terminal | undefined

    private usage: TokenUsage | undefined

    private exit: number | undefined

    private buffer = new Uint8Array(0)

    private pending = 0

    private networkWaits = 0

    private readonly expected: string | undefined

    private readonly transcript: TranscriptSink | undefined

    private stdout = Effect.fnUntraced(function* (this: Outcome, bytes: Uint8Array) {
        let start = 0

        for (;;) {
            const newline = bytes.indexOf(10, start)

            if (newline === -1) {
                if (start !== bytes.length && !this.append(bytes.subarray(start))) {
                    return yield* new AgentError({ reason: 'protocol' })
                }

                return
            }

            const line = bytes.subarray(start, newline)

            if (this.pending === 0) {
                if (line.length > MAX_RECORD_BYTES) {
                    return yield* new AgentError({ reason: 'protocol' })
                }

                yield* this.accept(line)
            } else {
                if (!this.append(line)) {
                    return yield* new AgentError({ reason: 'protocol' })
                }

                yield* this.accept(this.buffer.subarray(0, this.pending))
                this.pending = 0
            }

            start = newline + 1
        }
    })

    thread: string | undefined

    constructor(expected: string | undefined, transcript: TranscriptSink | undefined) {
        this.expected = expected
        this.transcript = transcript
    }

    private record(bytes: Uint8Array): boolean | Effect.Effect<void, AgentError> {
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

        const isNetworkWait =
            event.value.type === 'error' &&
            Option.getOrUndefined(decodeError(json.value))?.message.startsWith(NETWORK_WAIT) === true
        this.networkWaits = isNetworkWait ? this.networkWaits + 1 : 0

        if (this.networkWaits >= NETWORK_WAIT_LIMIT) {
            return Effect.fail(new AgentError({ reason: 'network' }))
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
                const completion = decodeCompletion(json.value)

                if (this.terminal !== undefined || Option.isNone(completion)) {
                    return false
                }

                const { usage } = completion.value
                this.usage = {
                    input: usage.input_tokens,
                    cachedInput: usage.cached_input_tokens,
                    ...(usage.cache_write_input_tokens !== undefined && {
                        cacheWriteInput: usage.cache_write_input_tokens,
                    }),
                    output: usage.output_tokens,
                    reasoningOutput: usage.reasoning_output_tokens,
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
                return this.transcript === undefined ? true : reportItem(this.transcript, event.value.type, json.value)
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

    private accept(bytes: Uint8Array) {
        const record = this.record(bytes)

        if (typeof record !== 'boolean') {
            return record
        }

        return record ? Effect.void : Effect.fail(new AgentError({ reason: 'protocol' }))
    }

    push(event: ExecEvent): Effect.Effect<void, AgentError> {
        if (this.exit !== undefined) {
            return Effect.fail(new AgentError({ reason: 'protocol' }))
        }

        switch (event._tag) {
            case 'Stdout': {
                return this.stdout(event.data)
            }

            case 'Stderr': {
                return Effect.void
            }

            case 'Exit': {
                this.exit = event.code

                return this.pending === 0 ? Effect.void : this.accept(this.buffer.subarray(0, this.pending))
            }
        }
    }

    finish(): Effect.Effect<TurnReport, Quota | AgentError> {
        const exitCode = this.exit

        if (exitCode === undefined) {
            return Effect.fail(new AgentError({ reason: 'protocol' }))
        }

        if (exitCode === 0) {
            return this.terminal === 'completed'
                ? Effect.succeed(this.usage === undefined ? {} : { usage: this.usage })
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
    transcript?: TranscriptSink,
): Effect.Effect<TurnReport, E | AgentError | Quota> => {
    const outcome = new Outcome(expected, transcript)

    return Effect.gen(function* () {
        yield* Stream.runForEach(events, (event) => outcome.push(event))

        return yield* outcome.finish()
    }).pipe(
        Effect.ensuring(Effect.suspend(() => (outcome.thread === undefined ? Effect.void : record(outcome.thread)))),
    )
}
