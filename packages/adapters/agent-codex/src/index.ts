import { Agent, AgentError } from '@loopfab/contracts'
import type { TranscriptItem, TranscriptSink } from '@loopfab/contracts'
import { WORK } from '@loopfab/sandbox'
import type { Command, Vm } from '@loopfab/sandbox'
import { Cause, Effect, Fiber, Layer, Option, Queue, Ref } from 'effect'

import { readOutcome } from './outcome.ts'
import { saveSession, sessionThread, writeSession } from './session.ts'

export interface CodexOptions {
    readonly baseUrl: string
    readonly model: string
    readonly secretEnv: string
    readonly timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 300_000
const TRANSCRIPT_QUEUE_SIZE = 32

const guestTimeout = () => Effect.fail(new AgentError({ reason: 'timeout' }))

const deliverTranscript = Effect.fnUntraced(function* <E>(
    run: (sink?: TranscriptSink) => Effect.Effect<void, E>,
    timeoutMs: number,
    transcript?: TranscriptSink,
) {
    if (transcript === undefined) {
        return yield* run().pipe(Effect.timeoutOrElse({ duration: timeoutMs, orElse: guestTimeout }))
    }

    const queue = yield* Queue.bounded<TranscriptItem, Cause.Done>(TRANSCRIPT_QUEUE_SIZE)
    const writer = yield* Effect.acquireRelease(
        Queue.take(queue).pipe(
            Effect.flatMap((item) => Effect.suspend(() => transcript(item))),
            Effect.forever,
            Effect.catchTag('Done', () => Effect.void),
            Effect.ensuring(Queue.shutdown(queue)),
            Effect.interruptible,
            Effect.forkDetach,
        ),
        (writer) => Effect.sync(() => writer.interruptUnsafe()).pipe(Effect.andThen(Queue.shutdown(queue))),
    )
    const enqueue: TranscriptSink = (item) => Queue.offer(queue, item).pipe(Effect.asVoid)

    return yield* Effect.gen(function* () {
        const outcome = yield* Effect.result(run(enqueue))
        yield* Queue.end(queue)
        yield* Fiber.join(writer)

        if (outcome._tag === 'Failure') {
            return yield* Effect.fail(outcome.failure)
        }
    }).pipe(Effect.timeoutOrElse({ duration: timeoutMs, orElse: guestTimeout }))
}, Effect.scoped)

const invocation = (options: CodexOptions): ((thread: string | undefined) => Command) | undefined => {
    const url = URL.parse(options.baseUrl)

    if (url?.protocol !== 'https:' || url.username || url.password) {
        return undefined
    }

    const flags = [
        '--json',
        '--ignore-user-config',
        '--ignore-rules',
        '--dangerously-bypass-approvals-and-sandbox',
        '-c',
        'model_provider="loopfab"',
        '-c',
        `model=${JSON.stringify(options.model)}`,
        '-c',
        'model_providers.loopfab.name="Loopfab"',
        '-c',
        `model_providers.loopfab.base_url=${JSON.stringify(url.href)}`,
        '-c',
        `model_providers.loopfab.env_key=${JSON.stringify(options.secretEnv)}`,
        '-c',
        'model_providers.loopfab.wire_api="responses"',
        '-c',
        'model_providers.loopfab.request_max_retries=0',
        '-c',
        'model_providers.loopfab.stream_max_retries=0',
        '-c',
        'projects."/work".trust_level="untrusted"',
    ]

    return (thread) => ({
        cmd: 'codex',
        cwd: WORK,
        args: thread === undefined ? ['exec', ...flags, '-'] : ['exec', 'resume', ...flags, thread, '-'],
    })
}

export const makeCodexAgent = (vm: Vm, options: CodexOptions): Layer.Layer<Agent> => {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const command = invocation(options)

    return Layer.effect(
        Agent,
        Effect.gen(function* () {
            const session = yield* Ref.make(Option.none<string>())

            return {
                save: Ref.get(session).pipe(
                    Effect.flatMap(
                        Option.match({
                            onNone: () => Effect.succeedNone,
                            onSome: (thread) => saveSession(vm, thread),
                        }),
                    ),
                ),
                restore: (saved) =>
                    Effect.gen(function* () {
                        if (Option.isSome(yield* Ref.get(session))) {
                            return yield* new AgentError({ reason: 'configuration' })
                        }

                        const [thread, path, data] = yield* sessionThread(saved)
                        yield* writeSession(vm, path, data)
                        yield* Ref.set(session, Option.some(thread))
                    }),
                run: (prompt, transcript) => {
                    if (command === undefined || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
                        return Effect.fail(new AgentError({ reason: 'configuration' }))
                    }

                    const run = (sink?: TranscriptSink) =>
                        Effect.scoped(
                            Effect.gen(function* () {
                                const thread = Option.getOrUndefined(yield* Ref.get(session))
                                const process = yield* vm.execStreamWithStdin(command(thread))
                                yield* Effect.zip(
                                    process.write(prompt).pipe(Effect.andThen(process.closeStdin)),
                                    readOutcome(
                                        process.events,
                                        thread,
                                        (started) => Ref.set(session, Option.some(started)),
                                        sink,
                                    ),
                                    { concurrent: true },
                                )
                            }),
                        ).pipe(
                            Effect.catchTag('RuntimeFailure', () => Effect.fail(new AgentError({ reason: 'runtime' }))),
                        )

                    return deliverTranscript(run, timeoutMs, transcript)
                },
            }
        }),
    )
}
