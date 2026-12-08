import type { Writable } from 'node:stream'

import { EventReporter, reportEvent, withEventSource } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
import { Clock, Config, Console, Context, Effect, Fiber, Logger, Option, Redacted, Semaphore } from 'effect'
import type { Terminal } from 'effect'

import { RunEnded } from './errors.ts'
import { API_KEY_ENV } from './request.ts'
import { shellCommand } from './rerun.ts'

type Channel = 'stdout' | 'stderr'
type WriteOutput = ((channel: Channel, text: string) => Effect.Effect<void>) & {
    readonly closed?: Effect.Effect<never>
}
export type Protect = (text: string) => string
type OutputLine = string | ((protect: Protect) => string)
type Display = (channel: Channel, text: OutputLine, hasTerminalControl?: boolean) => Effect.Effect<void>
type Key = Option.Option<Redacted.Redacted<string>>

const exitOutcomes: Partial<Record<number, string>> = { 2: 'refused', 130: 'interrupted' }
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

    const labels = [
        source.workItem,
        source.stage,
        source.step,
        source.vm,
        source.turn,
        source.group,
        source.reviewer,
        source.turnLabel,
    ]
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
    readonly rerunArgs?: readonly string[]
    readonly preview?: Extract<RunEvent, { readonly type: 'command.ended' }>['data']['preview']
}

const protectEvent = (event: RunEvent, protect: Protect): RunEvent => {
    switch (event.type) {
        case 'agent.message': {
            return { ...event, data: { itemId: protect(event.data.itemId), text: protect(event.data.text) } }
        }

        case 'agent.command.started':

        case 'agent.command.ended': {
            const { itemId, command } = event.data

            return {
                ...event,
                data: {
                    ...event.data,
                    itemId: protect(itemId),
                    command: protect(command),
                    ...('output' in event.data &&
                        event.data.output !== undefined && { output: protect(event.data.output) }),
                },
            }
        }

        case 'question.asked':

        case 'command.ended': {
            const { rerunArgs } = event.data
            const rerun =
                rerunArgs === undefined
                    ? {}
                    : {
                          rerunArgs: rerunArgs.map((text) => protect(text)),
                          rerun: shellCommand(rerunArgs, protect),
                      }

            if (event.type === 'question.asked') {
                const questions = event.data.questions.map(({ question, context, options, number }) => ({
                    question: protect(question),
                    number,
                    ...(context !== undefined && { context: protect(context) }),
                    ...(options !== undefined && { options: options.map((text) => protect(text)) }),
                }))

                return { ...event, data: { ...event.data, questions, ...rerun } }
            }

            const { preview } = event.data

            return {
                ...event,
                data: {
                    ...event.data,
                    ...rerun,
                    ...(preview !== undefined && {
                        preview: {
                            ...preview,
                            base: protect(preview.base),
                            head: protect(preview.head),
                            rules: preview.rules.map((text) => protect(text)),
                            files: preview.files.map(({ file, rules, ...entry }) => ({
                                ...entry,
                                file: {
                                    path: protect(file.path),
                                    ...(file.previousPath !== undefined && {
                                        previousPath: protect(file.previousPath),
                                    }),
                                },
                                ...(rules !== undefined && { rules: rules.map((text) => protect(text)) }),
                            })),
                            groups: preview.groups.map((group) => ({
                                ...group,
                                files: group.files.map((text) => protect(text)),
                                rules: group.rules.map((text) => protect(text)),
                            })),
                        },
                    }),
                },
            }
        }

        case 'run.state.saved': {
            const { ref, revision, checkpointRef, checkpointCommit } = event.data

            return {
                ...event,
                data: {
                    ...event.data,
                    ref: protect(ref),
                    revision: protect(revision),
                    ...(checkpointRef !== undefined && { checkpointRef: protect(checkpointRef) }),
                    ...(checkpointCommit !== undefined && { checkpointCommit: protect(checkpointCommit) }),
                },
            }
        }

        case 'published': {
            return { ...event, data: { branch: protect(event.data.branch), commit: protect(event.data.commit) } }
        }

        default: {
            return event
        }
    }
}

export const streamOutput = (stdout: Writable, stderr: Writable) => {
    const streams = { stdout, stderr }
    const write = (channel: Channel, text: string) =>
        Effect.callback<void>((resume) => {
            const stream = streams[channel]

            if (!stream.writable) {
                resume(Effect.interrupt)

                return
            }

            const onClose = () => {
                cleanup()
                resume(Effect.interrupt)
            }

            const cleanup = () => {
                stream.off('error', onClose)
                stream.off('close', onClose)
            }

            stream.once('error', onClose)
            stream.once('close', onClose)
            stream.write(text, 'utf8', (error) => {
                if (error) {
                    resume(Effect.interrupt)
                } else {
                    cleanup()
                    resume(Effect.void)
                }
            })
        })

    const closed = Effect.callback<never>((resume) => {
        const onClose = () => resume(Effect.interrupt)
        const watched = new Set([stdout, stderr])

        for (const stream of watched) {
            if (!stream.writable) {
                onClose()

                return
            }
        }

        for (const stream of watched) {
            stream.on('error', onClose)
            stream.on('close', onClose)
            stream.on('finish', onClose)
        }

        return Effect.sync(() => {
            for (const stream of watched) {
                stream.off('error', onClose)
                stream.off('close', onClose)
                stream.off('finish', onClose)
            }
        })
    })

    return Object.assign(write, { closed })
}

const protectWorkflowCommands = (text: string) => text.replaceAll(/^(?=[^\S\r\n]*(?:::|##\[))/gm, '| ')

const outputSettings = Effect.gen(function* () {
    const key = yield* Config.option(Config.Redacted(API_KEY_ENV))
    const secret = Option.map(key, Redacted.value)
    const githubActions = yield* Config.String('GITHUB_ACTIONS').pipe(Config.withDefault(''))
    const protect: Protect = (text) =>
        Option.isSome(secret) && secret.value !== '' ? text.replaceAll(secret.value, () => '[redacted]') : text
    const protectCommands = githubActions === 'true' ? protectWorkflowCommands : (text: string) => text

    return { key, protect, protectCommands }
})

export const writeDiagnostic = (write: WriteOutput, text: string) =>
    outputSettings.pipe(
        Effect.flatMap(({ protect, protectCommands }) =>
            write('stderr', protectCommands(escapeDisplay(protect(text))) + '\n'),
        ),
    )

export const runWithOutput = <R>(
    isJson: boolean,
    stage: string,
    write: WriteOutput,
    run: (key: Key) => Effect.Effect<CommandResult, RunEnded | Terminal.QuitError, R>,
) =>
    Effect.scoped(
        Effect.gen(function* () {
            const { key, protect, protectCommands } = yield* outputSettings
            const stdout = yield* Semaphore.make(1)
            const stderr = yield* Semaphore.make(1)
            const context = yield* Effect.context<never>()
            const send = (channel: Channel, text: string) =>
                (channel === 'stdout' ? stdout : stderr).withPermit(write(channel, protectCommands(text)))
            let sequence = 0

            const reporter = (source: EventSource, event: RunEvent) =>
                Effect.gen(function* () {
                    yield* stdout.withPermit(
                        Effect.gen(function* () {
                            const now = yield* Clock.currentTimeMillis
                            const protectedEvent = protectEvent(event, protect)
                            const protectedSource = {
                                ...source,
                                ...(source.workItem !== undefined && { workItem: protect(source.workItem) }),
                                ...(source.step !== undefined && { step: protect(source.step) }),
                                ...(source.group !== undefined && { group: protect(source.group) }),
                                ...(source.reviewer !== undefined && { reviewer: protect(source.reviewer) }),
                                ...(source.turnLabel !== undefined && { turnLabel: protect(source.turnLabel) }),
                            }
                            const text = isJson
                                ? JSON.stringify({
                                      version: 1,
                                      ...protectedSource,
                                      ...protectedEvent,
                                      timestamp: new Date(now).toISOString(),
                                      sequence: ++sequence,
                                  }) + '\n'
                                : humanLines(protectedSource, protectedEvent)

                            if (text !== '') {
                                yield* write('stdout', text)
                            }
                        }),
                    )
                })
            const logs = new Set<Fiber.Fiber<void>>()
            const logger = Logger.make((options) => {
                const fiber = Effect.runForkWith(context)(
                    send('stderr', escapeDisplay(protect(Logger.formatSimple.log(options))) + '\n'),
                )
                logs.add(fiber)
                fiber.addObserver(() => logs.delete(fiber))
            })

            const invocation = Effect.gen(function* () {
                const result: CommandResult = yield* run(key).pipe(
                    Effect.catchTags({
                        RunEnded: ({ code, workItem, rerunArgs }) =>
                            Effect.succeed({
                                outcome: exitOutcomes[code] ?? 'failed',
                                exitCode: code,
                                ...(workItem !== undefined && { workItem }),
                                ...(rerunArgs !== undefined && { rerunArgs }),
                            }),
                        QuitError: () => Effect.succeed({ outcome: 'interrupted', exitCode: 130 }),
                    }),
                )
                yield* Effect.forEach(logs, Fiber.join, { discard: true })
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
                    Effect.suspend(() => {
                        const rendered = typeof text === 'string' ? protect(text) : text(protect)

                        return send(
                            isJson ? 'stderr' : channel,
                            hasTerminalControl ? rendered : escapeDisplay(rendered),
                        )
                    }),
                ),
                Effect.provide(Logger.layer([logger])),
            )

            yield* (write.closed === undefined ? invocation : Effect.raceFirst(invocation, write.closed)).pipe(
                Effect.ensuring(Effect.suspend(() => Effect.forEach(logs, Fiber.interrupt, { discard: true }))),
            )
        }),
    )

export const processOutput = () => streamOutput(process.stdout, process.stderr)

export const defaultWriter = consoleWrite
