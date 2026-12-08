import { Agent, AgentError } from '@loopfab/contracts'
import type { TranscriptItem, TranscriptSink } from '@loopfab/contracts'
import { WORK } from '@loopfab/sandbox'
import type { Command, Vm } from '@loopfab/sandbox'
import { Cause, Clock, Deferred, Effect, Fiber, Layer, Option, Queue, Ref } from 'effect'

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
const TRANSCRIPT_DRAIN_MS = 5000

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
    const pauses = yield* Queue.bounded<{ startedAt: bigint; resumedAt: Deferred.Deferred<bigint> }>(1)
    const clock = yield* Clock.Clock
    let received = 0
    let delivered = 0
    const writer = yield* Effect.acquireRelease(
        Queue.take(queue).pipe(
            Effect.flatMap((item) => Effect.suspend(() => transcript(item))),
            Effect.tap(() =>
                Effect.sync(() => {
                    delivered++
                }),
            ),
            Effect.forever,
            Effect.catchTag('Done', () => Effect.void),
            Effect.ensuring(Queue.shutdown(queue)),
            Effect.interruptible,
            Effect.forkDetach,
        ),
        (writer) =>
            Effect.gen(function* () {
                writer.interruptUnsafe()
                yield* Queue.shutdown(queue)
                const omitted = received - delivered

                if (omitted > 0) {
                    yield* Effect.logWarning(`Dropped ${omitted} Codex transcript events`)
                }
            }),
    )
    const enqueue: TranscriptSink = Effect.fnUntraced(function* (item) {
        received++

        if (Queue.offerUnsafe(queue, item)) {
            return
        }

        const startedAt = clock.currentTimeNanosUnsafe()
        const resumedAt = yield* Deferred.make<bigint>()
        yield* Queue.offer(pauses, { startedAt, resumedAt })
        yield* Queue.offer(queue, item).pipe(
            Effect.ensuring(Effect.suspend(() => Deferred.succeed(resumedAt, clock.currentTimeNanosUnsafe()))),
        )
    })
    const timeout = Effect.gen(function* () {
        let deadline = clock.currentTimeNanosUnsafe() + BigInt(Math.ceil(timeoutMs)) * 1_000_000n

        for (;;) {
            const remaining = Number(deadline - clock.currentTimeNanosUnsafe()) / 1_000_000
            const pause = yield* Queue.take(pauses).pipe(
                Effect.timeoutOrElse({ duration: Math.max(0, remaining), orElse: guestTimeout }),
            )

            if (pause.startedAt >= deadline) {
                return yield* guestTimeout()
            }

            const resumedAt = yield* Deferred.await(pause.resumedAt)
            deadline += resumedAt - pause.startedAt
        }
    })

    return yield* Effect.raceFirst(run(enqueue), timeout).pipe(
        Effect.onExit((exit) =>
            Effect.gen(function* () {
                yield* Queue.end(queue)

                if (exit._tag !== 'Failure' || !Cause.hasInterruptsOnly(exit.cause)) {
                    yield* Fiber.await(writer).pipe(
                        Effect.interruptible,
                        Effect.timeoutOption(TRANSCRIPT_DRAIN_MS),
                        Effect.asVoid,
                    )
                }
            }),
        ),
    )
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
