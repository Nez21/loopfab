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
    readonly drop?: Effect.Effect<void>
}
type Display = (channel: Channel, text: string, hasTerminalControl?: boolean) => Effect.Effect<void>
type Key = Option.Option<Redacted.Redacted<string>>

const SHUTDOWN_MS = 5000
const DROPPED_OUTPUT = 'warning: output delivery timed out; pending output was dropped\n'

const consoleWrite: WriteOutput = (channel, text) =>
    (channel === 'stdout' ? Console.log : Console.error)(text.replace(/\n$/, ''))

const Output = Context.Reference<Display>('@loopfab/cli/Output', { defaultValue: () => consoleWrite })

export const output = {
    log: (line: string) => Effect.flatMap(Output, (write) => write('stdout', line + '\n')),
    error: (line: string) => Effect.flatMap(Output, (write) => write('stderr', line + '\n')),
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

const protectData = (event: RunEvent, protect: (text: string) => string): RunEvent => {
    switch (event.type) {
        case 'agent.message': {
            return { ...event, data: { ...event.data, text: protect(event.data.text) } }
        }

        case 'agent.command.started': {
            return { ...event, data: { ...event.data, command: protect(event.data.command) } }
        }

        case 'agent.command.ended': {
            const { command, output: commandOutput, ...data } = event.data

            return {
                ...event,
                data: {
                    ...data,
                    command: protect(command),
                    ...(commandOutput !== undefined && { output: protect(commandOutput) }),
                },
            }
        }

        case 'question.asked': {
            const { questions, rerun } = event.data
            const rerunArgs = event.data.rerunArgs?.map((text) => protect(text))

            return {
                ...event,
                data: {
                    questions: questions.map(({ question, context, options, number }) => ({
                        number,
                        question: protect(question),
                        ...(context !== undefined && { context: protect(context) }),
                        ...(options !== undefined && { options: options.map((text) => protect(text)) }),
                    })),
                    ...(rerunArgs === undefined
                        ? rerun !== undefined && { rerun: protect(rerun) }
                        : { rerun: shellCommand(rerunArgs), rerunArgs }),
                },
            }
        }

        case 'check.started':

        case 'review.group.started': {
            return { ...event, data: { ...event.data, name: protect(event.data.name) } }
        }

        case 'check.ended':

        case 'review.group.ended': {
            return { ...event, data: { ...event.data, name: protect(event.data.name) } }
        }

        case 'command.ended': {
            const { preview } = event.data

            if (preview === undefined) {
                return event
            }

            return {
                ...event,
                data: {
                    ...event.data,
                    preview: {
                        ...preview,
                        rules: preview.rules.map((text) => protect(text)),
                        files: preview.files.map(({ file, rules, ...decision }) => ({
                            ...decision,
                            file: {
                                ...file,
                                path: protect(file.path),
                                ...(file.previousPath !== undefined && { previousPath: protect(file.previousPath) }),
                            },
                            ...(rules !== undefined && { rules: rules.map((text) => protect(text)) }),
                        })),
                        groups: preview.groups.map((group) => ({
                            ...group,
                            files: group.files.map((text) => protect(text)),
                            rules: group.rules.map((text) => protect(text)),
                        })),
                    },
                },
            }
        }

        default: {
            return event
        }
    }
}

export const streamOutput = (stdout: Writable, stderr: Writable) => {
    let isDropped = false
    const closedOutput = Effect.die(new OutputClosed('output closed'))
    const write = (channel: Channel, text: string) =>
        Effect.callback<void>((resume) => {
            const stream = channel === 'stdout' ? stdout : stderr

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

    const drop = Effect.sync(() => {
        isDropped = true
        stdout.destroy()
        stderr.write(DROPPED_OUTPUT)
    })

    return Object.assign(write, { closed, drop, didDrop: () => isDropped })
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
    let pending: Fiber.Fiber<void> | undefined
    let isDropped = false
    const drain = Effect.fnUntraced(function* (deadline?: number) {
        const writer = pending

        if (writer === undefined) {
            return
        }

        const timedOut =
            deadline === undefined
                ? deadlineReached
                : Effect.raceFirst(deadlineReached, sleepUntil(deadline).pipe(Effect.interruptible))
        const result = yield* Effect.raceFirst(
            Fiber.await(writer).pipe(Effect.interruptible),
            timedOut.pipe(Effect.interruptible, Effect.as(false as const)),
        )
        pending = undefined

        if (result !== false) {
            return yield* result
        }

        isDropped = true
        yield* Fiber.interrupt(writer)
        yield* write.drop ?? write('stderr', DROPPED_OUTPUT).pipe(Effect.timeoutOption(1), Effect.asVoid)
    })
    const send = Effect.fnUntraced(function* (channel: Channel, text: string, isEndEvent = false) {
        const deadline = isEndEvent ? (yield* Clock.currentTimeMillis) + SHUTDOWN_MS : undefined
        yield* drain(deadline)

        if (isDropped) {
            return
        }

        yield* Effect.forkIn(write(channel, text), scope, { startImmediately: true }).pipe(
            Effect.map((writer) => {
                pending = writer
            }),
            Effect.uninterruptible,
        )
        yield* drain(deadline)
    })

    return { send, beginShutdown, drain }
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
            let hasSummary = false
            const { send, beginShutdown, drain } = yield* makeDelivery(write)
            const reporter = (source: EventSource, event: RunEvent) =>
                lock.withPermit(
                    Effect.gen(function* () {
                        if (!isJson && hasSummary && event.type === 'command.ended' && event.data.exitCode !== 130) {
                            return
                        }

                        const now = yield* Clock.currentTimeMillis
                        const protectedEvent = protectData(event, protect)
                        const text = isJson
                            ? JSON.stringify({
                                  version: 1,
                                  ...source,
                                  ...protectedEvent,
                                  timestamp: new Date(now).toISOString(),
                                  sequence: ++sequence,
                              }) + '\n'
                            : humanLines(source, protectedEvent)

                        if (text !== '') {
                            yield* send('stdout', text, event.type.endsWith('.ended'))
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
                        RunEnded: ({ code }) =>
                            Effect.succeed({ outcome: code === 2 ? 'refused' : 'failed', exitCode: code }),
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
                        Effect.sync(() => {
                            hasSummary ||= !hasTerminalControl
                        }).pipe(
                            Effect.andThen(
                                send(
                                    isJson ? 'stderr' : channel,
                                    hasTerminalControl ? protect(text) : escapeDisplay(protect(text)),
                                ),
                            ),
                        ),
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
                                Effect.andThen(lock.withPermit(drain()).pipe(Effect.ignoreCause)),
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
