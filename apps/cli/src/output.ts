import type { Writable } from 'node:stream'
import { styleText } from 'node:util'

import { EventReporter, reportEvent, withEventSource } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
import { Clock, Config, Console, Context, Effect, Fiber, Logger, Option, Redacted, Semaphore } from 'effect'
import type { Terminal } from 'effect'
import { CliOutput } from 'effect/cli'

import { RunEnded } from './errors.ts'
import { API_KEY_ENV } from './request.ts'
import { shellCommand } from './rerun.ts'
import { RunNoteCell, appendEntry, makeRecorder } from './telemetry.ts'
import type { RunNote } from './telemetry.ts'
import { addTranscript, makeTranscriber } from './transcripts.ts'

type Channel = 'stdout' | 'stderr'
type WriteOutput = ((channel: Channel, text: string) => Effect.Effect<void>) & {
    readonly closed?: Effect.Effect<never>
    readonly stdout?: Writable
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

export const escapeDisplay = (text: string) =>
    text
        .split('\n')
        .map((line) => escapeControls(line))
        .join('\n')

const humanPrefix = () => {
    let isHeaded = false
    const turnsByStep = new Map<string, Map<string, number>>()

    return (source: EventSource, protectedSource: EventSource) => {
        const { stage, step, turn } = source
        let ordinal: number | undefined

        if (turn !== undefined) {
            const key = JSON.stringify([stage, step ?? stage])
            const turns = turnsByStep.get(key) ?? new Map<string, number>()
            ordinal = turns.get(turn) ?? turns.size + 1
            turns.set(turn, ordinal)
            turnsByStep.set(key, turns)
        }

        const stageStep = [protectedSource.stage, step === stage ? undefined : protectedSource.step]
            .filter(Boolean)
            .join('/')
        const { workItem, turnLabel, group, reviewer } = protectedSource
        const labels = [
            stageStep,
            turnLabel ?? (ordinal === undefined ? undefined : `t${ordinal}`),
            turnLabel === undefined ? group : undefined,
            turnLabel === undefined ? reviewer : undefined,
        ]
            .filter(Boolean)
            .join(' ')
        const heading = !isHeaded && workItem ? escapeControls(workItem) + ': ' : ''
        isHeaded ||= heading !== ''

        return { heading, brackets: labels === '' ? '' : `[${escapeControls(labels)}]` }
    }
}

const displayLines = (text: string) => text.replace(/\n$/, '').split('\n')

const shellScript = (command: string) =>
    /^\/bin\/(?:sh|bash)[ \t]+-lc[ \t]+(?:'([^']*)'|"((?:[^"\\]|\\[\s\S])*)")$/.exec(command)

const machineOnlyKeys = new Set(['durationMs', 'usage'])
const successfulStageOutcomes = new Set(['published', 'clean', 'passed', 'archived', 'skipped', 'scored'])

const humanLines = (
    prefix: ReturnType<typeof humanPrefix>,
    source: EventSource,
    protectedSource: EventSource,
    event: RunEvent,
    protect: Protect,
    protectCommands: Protect,
    stream: Writable | undefined,
) => {
    if (event.type === 'question.asked') {
        return ''
    }

    const { heading, brackets } = prefix(source, protectedSource)
    const style = (color: 'dim' | 'cyan' | 'red', text: string) =>
        stream === undefined || text === '' ? text : styleText(color, text, { stream })
    const separator = brackets === '' ? '' : ' '
    const opening = heading + brackets + separator
    const styledOpening = heading + style('dim', brackets) + separator
    const indent = ' '.repeat(CliOutput.displayWidth(opening))
    const render = (lines: string[], styledLines = lines) =>
        lines
            .map((line, index) => {
                const plain = (index === 0 ? opening : indent) + line
                const shielded = protectCommands(plain)
                const shield = shielded.slice(0, shielded.length - plain.length)

                return shield + (index === 0 ? styledOpening : indent) + styledLines[index] + '\n'
            })
            .join('')

    switch (event.type) {
        case 'agent.message': {
            const [first, ...rest] = displayLines(escapeDisplay(event.data.text))

            const lines = ['> ' + first, ...rest]

            return render(
                lines,
                lines.map((line) => style('cyan', line)),
            )
        }

        case 'agent.command.started':

        case 'agent.command.ended': {
            const { command } = event.data
            const wrapper = shellScript(command)
            const [first, ...rest] = displayLines(escapeDisplay(wrapper?.[1] ?? wrapper?.[2] ?? command))
            const lines = ['$ ' + first, ...rest]
            const styled = lines.map((line) => style('cyan', line))

            if (event.type === 'agent.command.ended') {
                const { exitCode, output } = event.data

                if (exitCode !== undefined) {
                    const suffix = '(exit ' + exitCode + ')'
                    lines[lines.length - 1] += ' ' + suffix
                    styled[styled.length - 1] += ' ' + style(exitCode === 0 ? 'cyan' : 'red', suffix)
                }

                if (output) {
                    const captured = displayLines(escapeDisplay(output))
                    const visible = captured.slice(0, 5)

                    if (captured.length > 5) {
                        visible.push('… ' + (captured.length - 5) + ' more lines')
                    }

                    lines.push(...visible)
                    styled.push(...visible.map((line) => style('cyan', line)))
                }
            }

            return render(lines, styled)
        }

        case 'agent.files.changed': {
            const { changes, outcome } = event.data
            const files = changes.map(({ path, kind }) => `~ ${kind} ${escapeDisplay(path).replaceAll('\n', ' ')}`)
            const suffix = outcome === 'failed' ? ' (failed)' : ''

            return render(
                files.map((line) => line + suffix),
                files.map((line) => style('cyan', line) + style('red', suffix)),
            )
        }

        default: {
            const entries = Object.entries(event.data).filter(([key]) => !machineOnlyKeys.has(key))
            const fields =
                event.type === 'command.ended'
                    ? [
                          ['outcome', event.data.outcome],
                          ['exit', '(exit ' + event.data.exitCode + ')'],
                      ]
                    : entries
            const plain = fields.map(([key, value]) => {
                const text = String(value ?? '')

                return escapeDisplay(key === 'name' ? protect(text) : text)
            })
            const styled = fields.map(([key, value], index) => {
                const isFailure =
                    (key === 'outcome' &&
                        (value === 'failed' ||
                            value === 'refused' ||
                            (event.type === 'stage.ended' && !successfulStageOutcomes.has(event.data.outcome)))) ||
                    (key === 'exit' && event.type === 'command.ended' && event.data.exitCode !== 0)

                return isFailure ? style('red', plain[index]!) : plain[index]!
            })

            const lifecycleLines = (parts: string[]) => {
                const text = parts.join(' ').replace(/\n$/, '')

                return (event.type + (text === '' ? '' : ' ' + text)).split('\n')
            }

            return render(lifecycleLines(plain), lifecycleLines(styled))
        }
    }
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
        case 'turn.started': {
            return { ...event, data: {} }
        }

        case 'agent.message': {
            return { ...event, data: { itemId: protect(event.data.itemId), text: protect(event.data.text) } }
        }

        case 'agent.files.changed': {
            const { itemId, changes, outcome } = event.data

            return {
                ...event,
                data: {
                    itemId: protect(itemId),
                    changes: changes.map(({ path, kind }) => ({ path: protect(path), kind })),
                    outcome,
                },
            }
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

    return Object.assign(write, { closed, stdout })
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

export const shieldLines = (lines: readonly string[]) =>
    Effect.map(outputSettings, ({ protectCommands }) => lines.map((line) => protectCommands(line)))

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
            const prefix = humanPrefix()
            let sequence = 0
            const note: RunNote = {}
            const recorder = makeRecorder(stage, yield* Clock.currentTimeMillis)
            const transcriber = makeTranscriber(stage, protect)
            const adding = yield* Semaphore.make(1)
            let hasTranscriptWarning = false
            let ended: CommandResult | undefined

            const warn = (text: string) => send('stderr', escapeDisplay(protect(`warning: ${text}`)) + '\n')

            const keepTranscript = (id: string, text: string) =>
                note.repository === undefined || note.keepsTranscripts === false
                    ? Effect.void
                    : adding.withPermit(addTranscript(note.repository, id, text)).pipe(
                          Effect.catch((error) => {
                              if (hasTranscriptWarning) {
                                  return Effect.void
                              }

                              hasTranscriptWarning = true

                              return warn(`cannot keep transcripts of ${id}: ${error.detail ?? error.operation}`)
                          }),
                      )

            const reporter = (source: EventSource, event: RunEvent) =>
                Effect.gen(function* () {
                    const observedAt = yield* Clock.currentTimeMillis
                    recorder.observe(source, event, observedAt)
                    transcriber.observe(source, event, observedAt)
                    const transcript = transcriber.take(source, event, note)

                    if (transcript !== undefined) {
                        yield* keepTranscript(transcript.id, transcript.text)
                    }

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
                                : humanLines(
                                      prefix,
                                      source,
                                      protectedSource,
                                      protectedEvent,
                                      protect,
                                      protectCommands,
                                      write.stdout,
                                  )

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
                ended = result
                const { workItem, ...data } = result
                yield* withEventSource(reportEvent({ type: 'command.ended', data }), {
                    stage,
                    ...(workItem !== undefined && { workItem }),
                })

                if (data.exitCode !== 0) {
                    return yield* new RunEnded({ code: data.exitCode })
                }
            }).pipe(
                Effect.provideService(RunNoteCell, note),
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

            const saveTelemetry = Effect.gen(function* () {
                const result = ended ?? { outcome: 'interrupted', exitCode: 130 }
                const recorded = recorder.finish(note, result, yield* Clock.currentTimeMillis)

                if (recorded === undefined || note.repository === undefined) {
                    return
                }

                yield* appendEntry(note.repository, recorded.id, recorded.entry).pipe(
                    Effect.catch((error) =>
                        warn(`cannot record telemetry for ${recorded.id}: ${error.detail ?? error.operation}`),
                    ),
                )
            })

            yield* (write.closed === undefined ? invocation : Effect.raceFirst(invocation, write.closed)).pipe(
                Effect.ensuring(Effect.suspend(() => Effect.forEach(logs, Fiber.interrupt, { discard: true }))),
                Effect.ensuring(Effect.uninterruptible(saveTelemetry.pipe(Effect.ignore))),
            )
        }),
    )

export const processOutput = () => streamOutput(process.stdout, process.stderr)

export const defaultWriter = consoleWrite
