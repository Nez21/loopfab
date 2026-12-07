import type { Writable } from 'node:stream'

import { EventReporter, reportEvent, withEventSource } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
import { Clock, Config, Console, Context, Effect, Logger, Option, Redacted, Semaphore } from 'effect'
import type { Terminal } from 'effect'

import { RunEnded } from './errors.ts'
import { API_KEY_ENV } from './request.ts'

type Channel = 'stdout' | 'stderr'
type WriteOutput = (channel: Channel, text: string) => Effect.Effect<void>
type Display = (channel: Channel, text: string, hasTerminalControl?: boolean) => Effect.Effect<void>
type Key = Option.Option<Redacted.Redacted<string>>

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

const humanLines = (source: EventSource, event: RunEvent, protect: (text: string) => string) => {
    if (event.type === 'command.ended' || event.type === 'question.asked') {
        return ''
    }

    const labels = [source.workItem, source.stage, source.step, source.vm, source.turn]
        .filter((label) => label !== undefined)
        .map((label) => escapeControls(protect(label)))
    const prefix = `[${labels.join(' / ')}] ${event.type}`
    const text = (() => {
        switch (event.type) {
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

    return protect(text)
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

export const streamOutput =
    (stdout: Writable, stderr: Writable): WriteOutput =>
    (channel, text) =>
        Effect.callback<void>((resume) => {
            const stream = channel === 'stdout' ? stdout : stderr
            const fail = () => resume(Effect.die(new OutputClosed('output closed')))

            if (!stream.writable) {
                fail()

                return
            }

            const cleanup = () => {
                stream.off('error', onClose)
                stream.off('close', onClose)
            }

            const onClose = () => {
                cleanup()
                fail()
            }

            stream.once('error', onClose)
            stream.once('close', onClose)
            stream.write(text, 'utf8', (error) => {
                if (error) {
                    fail()
                } else {
                    cleanup()
                    resume(Effect.void)
                }
            })
        })

export const runWithOutput = <R>(
    isJson: boolean,
    stage: string,
    write: WriteOutput,
    run: (key: Key) => Effect.Effect<CommandResult, RunEnded | Terminal.QuitError, R>,
) =>
    Effect.gen(function* () {
        const key = yield* Config.option(Config.Redacted(API_KEY_ENV))
        const secret = Option.map(key, Redacted.value)
        const protect = (text: string) =>
            Option.isSome(secret) && secret.value !== '' ? text.replaceAll(secret.value, () => '[redacted]') : text
        const lock = yield* Semaphore.make(1)
        let sequence = 0
        const reporter = (source: EventSource, event: RunEvent) =>
            lock.withPermit(
                Effect.gen(function* () {
                    const now = yield* Clock.currentTimeMillis
                    const text = isJson
                        ? JSON.stringify(
                              {
                                  version: 1,
                                  ...source,
                                  ...event,
                                  timestamp: new Date(now).toISOString(),
                                  sequence: ++sequence,
                              },
                              (_, value: unknown) => (typeof value === 'string' ? protect(value) : value),
                          ) + '\n'
                        : humanLines(source, event, protect)

                    if (text !== '') {
                        yield* write('stdout', text)
                    }
                }),
            )
        const log = yield* Console.Console
        const logger = Logger.make((options) => log.error(escapeDisplay(protect(Logger.formatSimple.log(options)))))

        yield* Effect.gen(function* () {
            const result: CommandResult = yield* run(key).pipe(
                Effect.catchTags({
                    RunEnded: ({ code }) =>
                        Effect.succeed({ outcome: code === 2 ? 'refused' : 'failed', exitCode: code }),
                    QuitError: () => Effect.succeed({ outcome: 'interrupted', exitCode: 130 }),
                }),
            )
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
                    write(
                        isJson ? 'stderr' : channel,
                        hasTerminalControl ? protect(text) : escapeDisplay(protect(text)),
                    ),
                ),
            ),
            Effect.provide(Logger.layer([logger])),
        )
    }).pipe(
        Effect.catchDefect((defect) =>
            defect instanceof OutputClosed ? Effect.fail(new RunEnded({ code: 1 })) : Effect.die(defect),
        ),
    )

export const defaultWriter = consoleWrite
