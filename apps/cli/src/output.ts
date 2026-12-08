import { randomUUID } from 'node:crypto'
import { fstatSync } from 'node:fs'
import type { Writable } from 'node:stream'

import { EventReporter, reportEvent, withEventSource } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
import {
    Clock,
    Config,
    Console,
    Context,
    Deferred,
    Effect,
    Fiber,
    Logger,
    Option,
    Redacted,
    Runtime,
    Semaphore,
} from 'effect'
import type { Terminal } from 'effect'

import { RunEnded } from './errors.ts'
import { API_KEY_ENV } from './request.ts'
import { shellCommand } from './rerun.ts'

type Channel = 'stdout' | 'stderr'
type WriteOutput = ((channel: Channel, text: string) => Effect.Effect<void>) & {
    readonly closed?: Effect.Effect<never>
    readonly drop?: (channel: Channel) => Effect.Effect<void>
    readonly warn?: (channel: Channel, text: string) => Effect.Effect<void>
}
type Protect = (text: string) => string
type OutputLine = string | ((protect: Protect) => string)
type Display = (channel: Channel, text: OutputLine, hasTerminalControl?: boolean) => Effect.Effect<void>
type Key = Option.Option<Redacted.Redacted<string>>

const SHUTDOWN_MS = 5000
const droppedWarning = (count: number) =>
    `warning: output delivery timed out; dropped ${count} ${count === 1 ? 'event' : 'events'}\n`

const consoleWrite: WriteOutput = (channel, text) =>
    (channel === 'stdout' ? Console.log : Console.error)(text.replace(/\n$/, ''))

const Output = Context.Reference<Display>('@loopfab/cli/Output', {
    defaultValue: () => (channel, text) =>
        consoleWrite(channel, typeof text === 'string' ? text : text((value) => value)),
})

const withNewline = (line: OutputLine): OutputLine =>
    typeof line === 'string' ? line + '\n' : (protect) => line(protect) + '\n'

export const output = {
    log: (line: OutputLine) => Effect.flatMap(Output, (write) => write('stdout', withNewline(line))),
    error: (line: OutputLine) => Effect.flatMap(Output, (write) => write('stderr', withNewline(line))),
    prompt: (text: string) => Effect.flatMap(Output, (write) => write('stderr', text, true)),
}

const escapeControls = (text: string) =>
    text.replaceAll(
        /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
        (character) => String.raw`\u{` + character.codePointAt(0)!.toString(16) + '}',
    )

const escapeDisplay = (text: string) =>
    text
        .split('\n')
        .map((line) => escapeControls(line))
        .join('\n')

const humanLines = (source: EventSource, event: RunEvent) => {
    if (event.type === 'question.asked') {
        return ''
    }

    const labels = [source.workItem, source.stage, source.step, source.vm, source.turn]
        .filter((label) => label !== undefined)
        .map((label) => escapeControls(label))
    const prefix = `[${labels.join(' / ')}] ${event.type}`
    const text = (() => {
        switch (event.type) {
            case 'command.ended': {
                return `${event.data.outcome} (exit ${event.data.exitCode})`
            }

            case 'agent.message': {
                return event.data.text
            }

            case 'agent.command.started': {
                return event.data.command
            }

            case 'agent.command.ended': {
                return [
                    event.data.exitCode === undefined
                        ? event.data.command
                        : `${event.data.command} (exit ${event.data.exitCode})`,
                    event.data.output,
                ]
                    .filter((line) => line !== undefined)
                    .join('\n')
            }

            default: {
                return Object.values(event.data).join(' ')
            }
        }
    })()

    return text
        .split('\n')
        .map((line) => `${prefix}${line === '' ? '' : ' ' + escapeControls(line)}\n`)
        .join('')
}

interface CommandResult {
    readonly workItem?: string
    readonly outcome: string
    readonly exitCode: number
    readonly preview?: Extract<RunEvent, { readonly type: 'command.ended' }>['data']['preview']
}

class OutputClosed extends Error {}

const protectValues = (value: unknown, protect: Protect): unknown => {
    if (typeof value === 'string') {
        return protect(value)
    }

    if (Array.isArray(value)) {
        return value.map((item: unknown) => protectValues(item, protect))
    }

    if (value !== null && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, protectValues(item, protect)]))
    }

    return value
}

const protectEvent = (event: RunEvent, protect: Protect): RunEvent => {
    const protectedEvent = { ...event, data: protectValues(event.data, protect) } as RunEvent

    if (protectedEvent.type === 'question.asked' && protectedEvent.data.rerunArgs !== undefined) {
        return {
            ...protectedEvent,
            data: { ...protectedEvent.data, rerun: shellCommand(protectedEvent.data.rerunArgs) },
        }
    }

    return protectedEvent
}

export const streamOutput = (stdout: Writable, stderr: Writable) => {
    let isDropped = false
    const closedOutput = Effect.die(new OutputClosed('output closed'))
    const getStream = (channel: Channel) => (channel === 'stdout' ? stdout : stderr)
    const write = (channel: Channel, text: string) =>
        Effect.callback<void>((resume) => {
            const stream = getStream(channel)

            if (!stream.writable) {
                resume(closedOutput)

                return
            }

            const cleanup = () => {
                stream.off('error', onClose)
                stream.off('close', onClose)
            }

            const onClose = () => {
                cleanup()
                resume(closedOutput)
            }

            stream.once('error', onClose)
            stream.once('close', onClose)
            stream.write(text, 'utf8', (error) => {
                if (error) {
                    resume(closedOutput)
                } else {
                    cleanup()
                    resume(Effect.void)
                }
            })

            return Effect.sync(cleanup)
        })

    const closed = Effect.callback<never>((resume) => {
        const onClose = () => {
            if (!isDropped) {
                resume(closedOutput)
            }
        }

        if (!stdout.writable) {
            onClose()

            return
        }

        stdout.on('error', onClose)
        stdout.on('close', onClose)
        stdout.on('finish', onClose)

        return Effect.sync(() => {
            stdout.off('error', onClose)
            stdout.off('close', onClose)
            stdout.off('finish', onClose)
        })
    })

    const drop = (channel: Channel) =>
        Effect.sync(() => {
            isDropped = true
            getStream(channel).destroy()
        })
    const warn = (channel: Channel, text: string) =>
        Effect.sync(() => {
            const stream = getStream(channel)

            if (!stream.writable) {
                return
            }

            const cleanup = () => {
                stream.off('error', cleanup)
                stream.off('close', cleanup)
            }

            stream.once('error', cleanup)
            stream.once('close', cleanup)
            stream.write(text, 'utf8', (error) => {
                if (!error) {
                    cleanup()
                }
            })
        })

    return Object.assign(write, { closed, drop, warn, didDrop: () => isDropped })
}

const sleepUntil = (deadline: number) =>
    Clock.currentTimeMillis.pipe(Effect.flatMap((now) => Effect.sleep(Math.max(0, deadline - now))))

const makeDelivery = Effect.fnUntraced(function* (write: WriteOutput) {
    const scope = yield* Effect.scope
    const shutdown = yield* Deferred.make<number>()
    const beginShutdown = Clock.currentTimeMillis.pipe(
        Effect.flatMap((now) => Deferred.succeed(shutdown, now + SHUTDOWN_MS)),
    )
    const deadlineReached = Deferred.await(shutdown).pipe(Effect.flatMap(sleepUntil), Effect.interruptible)
    let pending: { fiber: Fiber.Fiber<void>; channel: Channel; isEvent: boolean } | undefined
    let stalled: Channel | undefined
    let droppedEvents = 0

    const drain = Effect.fnUntraced(function* () {
        const writer = pending

        if (writer === undefined) {
            return
        }

        const result = yield* Effect.raceFirst(
            Fiber.await(writer.fiber).pipe(Effect.interruptible),
            deadlineReached.pipe(Effect.as(false as const)),
        )
        pending = undefined

        if (result !== false) {
            return yield* result
        }

        stalled = writer.channel
        droppedEvents += Number(writer.isEvent)
        writer.fiber.interruptUnsafe()
        yield* write.drop?.(stalled) ?? Effect.void
    })
    const send = Effect.fnUntraced(function* (channel: Channel, text: string, isEvent = false) {
        yield* drain()

        if (stalled !== undefined) {
            droppedEvents += Number(isEvent)

            return
        }

        yield* Effect.forkIn(Effect.interruptible(write(channel, text)), scope, { startImmediately: true }).pipe(
            Effect.map((fiber) => {
                pending = { fiber, channel, isEvent }
            }),
            Effect.uninterruptible,
        )
        yield* drain()
    })
    const finish = Effect.fnUntraced(function* (
        formatWarning: (channel: Channel, count: number) => Effect.Effect<string>,
    ) {
        yield* drain()

        if (stalled === undefined) {
            return
        }

        const channel = stalled === 'stdout' ? 'stderr' : 'stdout'
        const text = yield* formatWarning(channel, droppedEvents)
        yield* (
            write.warn?.(channel, text) ??
                write(channel, text).pipe(Effect.interruptible, Effect.timeoutOption(1), Effect.asVoid)
        )
    })

    return { send, beginShutdown, finish }
})

export const runWithOutput = <R>(
    isJson: boolean,
    stage: string,
    write: WriteOutput,
    run: (key: Key) => Effect.Effect<CommandResult, RunEnded | Terminal.QuitError, R>,
) =>
    Effect.scoped(
        Effect.gen(function* () {
            const key = yield* Config.option(Config.Redacted(API_KEY_ENV))
            const secret = Option.map(key, Redacted.value)
            const protect = (text: string) =>
                Option.isSome(secret) && secret.value !== '' ? text.replaceAll(secret.value, () => '[redacted]') : text
            const lock = yield* Semaphore.make(1)
            const githubActions = yield* Config.String('GITHUB_ACTIONS').pipe(Config.withDefault(''))
            const token = !isJson && githubActions === 'true' ? randomUUID() : undefined
            let sequence = 0
            const { send, beginShutdown, finish } = yield* makeDelivery(write)
            const formatWarning = (channel: Channel, droppedEvents: number) =>
                isJson && channel === 'stdout'
                    ? Clock.currentTimeMillis.pipe(
                          Effect.map(
                              (now) =>
                                  JSON.stringify({
                                      version: 1,
                                      type: 'output.warning',
                                      timestamp: protect(new Date(now).toISOString()),
                                      sequence: ++sequence,
                                      stage: protect(stage),
                                      data: { droppedEvents },
                                  }) + '\n',
                          ),
                      )
                    : Effect.succeed(droppedWarning(droppedEvents))

            const reporter = (source: EventSource, event: RunEvent) =>
                lock.withPermit(
                    Effect.gen(function* () {
                        const now = yield* Clock.currentTimeMillis
                        const protectedEvent = protectEvent(event, protect)
                        const protectedSource = protectValues(source, protect) as EventSource
                        const text = isJson
                            ? JSON.stringify({
                                  version: 1,
                                  ...protectedSource,
                                  ...protectedEvent,
                                  timestamp: protect(new Date(now).toISOString()),
                                  sequence: ++sequence,
                              }) + '\n'
                            : humanLines(protectedSource, protectedEvent)

                        if (text !== '') {
                            yield* send('stdout', text, true)
                        }
                    }),
                )
            const log = yield* Console.Console
            const logger = Logger.make((options) => log.error(escapeDisplay(protect(Logger.formatSimple.log(options)))))

            const invocation = Effect.gen(function* () {
                if (token !== undefined) {
                    yield* send('stdout', `::stop-commands::${token}\n`)
                }

                const result: CommandResult = yield* run(key).pipe(
                    Effect.catchTags({
                        RunEnded: ({ code, workItem }) =>
                            Effect.succeed({
                                outcome: code === 2 ? 'refused' : 'failed',
                                exitCode: code,
                                ...(workItem !== undefined && { workItem }),
                            }),
                        QuitError: () => Effect.succeed({ outcome: 'interrupted', exitCode: 130 }),
                    }),
                )
                yield* beginShutdown
                const { workItem, ...data } = result
                yield* withEventSource(reportEvent({ type: 'command.ended', data }), {
                    stage,
                    ...(workItem !== undefined && { workItem }),
                })

                if (data.exitCode !== 0) {
                    return yield* new RunEnded({ code: data.exitCode })
                }
            }).pipe(
                Effect.provideService(EventReporter, reporter),
                Effect.provideService(Output, (channel, text, hasTerminalControl) =>
                    lock.withPermit(
                        Effect.suspend(() => {
                            const rendered = typeof text === 'string' ? protect(text) : text(protect)

                            return send(
                                isJson ? 'stderr' : channel,
                                hasTerminalControl ? rendered : escapeDisplay(rendered),
                            )
                        }),
                    ),
                ),
                Effect.provide(Logger.layer([logger])),
                Effect.ensuring(
                    token === undefined
                        ? Effect.void
                        : beginShutdown.pipe(Effect.andThen(send('stdout', `::${token}::\n`))),
                ),
            )

            yield* Effect.uninterruptibleMask((restore) =>
                Effect.gen(function* () {
                    const worker = yield* invocation.pipe(Effect.interruptible, Effect.forkChild)
                    const completion = Fiber.join(worker)

                    return yield* restore(
                        write.closed === undefined ? completion : Effect.raceFirst(completion, write.closed),
                    ).pipe(
                        Effect.ensuring(
                            beginShutdown.pipe(
                                Effect.andThen(Fiber.interrupt(worker)),
                                Effect.andThen(lock.withPermit(finish(formatWarning)).pipe(Effect.ignoreCause)),
                            ),
                        ),
                    )
                }),
            )
        }),
    ).pipe(
        Effect.catchDefect((defect) =>
            defect instanceof OutputClosed ? Effect.fail(new RunEnded({ code: 1 })) : Effect.die(defect),
        ),
    )

export const processOutput = () => {
    const stdout = process.stdout
    const writer = streamOutput(stdout, process.stderr)
    const probe = Effect.sleep(250).pipe(
        Effect.andThen(
            Effect.suspend(() => (writer.didDrop() || stdout.writableLength > 0 ? Effect.void : writer('stdout', ''))),
        ),
        Effect.forever,
    )
    const write = fstatSync(stdout.fd).isSocket()
        ? Object.assign(writer, { closed: Effect.raceFirst(writer.closed, probe) })
        : writer
    const teardown: Runtime.Teardown = (exit, onExit) =>
        Runtime.defaultTeardown(exit, (code) => {
            if (code === 0 && write.didDrop()) {
                // oxlint-disable-next-line unicorn/no-process-exit
                process.exit(code)
            }

            onExit(code)
        })

    return { write, teardown }
}

export const defaultWriter = consoleWrite
