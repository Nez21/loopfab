import { Transcripts } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
import { makeGitTranscripts } from '@loopfab/state-gitref'
import { Context, Effect, Option, Schema } from 'effect'
import type { Layer } from 'effect'

import type { RunNote } from './telemetry.ts'

export const OUTPUT_EDGE_BYTES = 16 * 1024
export const MAX_ITEMS_BYTES = 2 * 1024 * 1024

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const TranscriptHeader = Schema.Struct({
    command: Schema.String,
    workflow: Schema.optionalKey(Schema.String),
    base: Schema.optionalKey(Schema.String),
    stage: Schema.optionalKey(Schema.String),
    step: Schema.optionalKey(Schema.String),
    label: Schema.optionalKey(Schema.String),
    model: Schema.optionalKey(Schema.String),
    startedAt: Schema.String,
    durationMs: Count,
    outcome: Schema.String,
    reason: Schema.optionalKey(Schema.String),
    prompt: Schema.String,
    omittedItems: Schema.optionalKey(Count),
})

const TranscriptItem = Schema.Union([
    Schema.Struct({ type: Schema.Literal('message'), text: Schema.String }),
    Schema.Struct({
        type: Schema.Literal('command'),
        command: Schema.String,
        output: Schema.optionalKey(Schema.String),
        exitCode: Schema.optionalKey(Schema.Int),
    }),
    Schema.Struct({
        type: Schema.Literal('edit'),
        changes: Schema.Array(
            Schema.Struct({ path: Schema.String, kind: Schema.Literals(['add', 'update', 'delete']) }),
        ),
        outcome: Schema.Literals(['applied', 'failed']),
    }),
])
type TranscriptItem = typeof TranscriptItem.Type

export interface Transcript {
    readonly header: typeof TranscriptHeader.Type
    readonly items: readonly TranscriptItem[]
}

const decodeHeader = Schema.decodeUnknownOption(Schema.fromJsonString(TranscriptHeader), { onExcessProperty: 'error' })
const decodeItem = Schema.decodeUnknownOption(Schema.fromJsonString(TranscriptItem), { onExcessProperty: 'error' })

export const decodeTranscript = (text: string): Option.Option<Transcript> => {
    const [first = '', ...rest] = text.split('\n').filter((line) => line !== '')

    return Option.all({ header: decodeHeader(first), items: Option.all(rest.map((line) => decodeItem(line))) })
}

export const TranscriptStore = Context.Reference<(repository: string) => Layer.Layer<Transcripts>>(
    '@loopfab/cli/TranscriptStore',
    { defaultValue: () => makeGitTranscripts },
)

const isContinuation = (byte: number | undefined) => byte !== undefined && byte >> 6 === 0b10

const shortenOutput = (output: string) => {
    const bytes = Buffer.from(output)

    if (bytes.length <= 2 * OUTPUT_EDGE_BYTES) {
        return output
    }

    let end = OUTPUT_EDGE_BYTES
    let start = bytes.length - OUTPUT_EDGE_BYTES

    while (isContinuation(bytes[end])) {
        end -= 1
    }

    while (isContinuation(bytes[start])) {
        start += 1
    }

    return `${bytes.toString('utf8', 0, end)}\n[${start - end} bytes left out]\n${bytes.toString('utf8', start)}`
}

const withinLimit = (items: readonly TranscriptItem[]) => {
    const lines: string[] = []
    let size = 0

    for (const item of items) {
        const line = JSON.stringify(item)
        size += Buffer.byteLength(line) + 1

        if (size > MAX_ITEMS_BYTES) {
            break
        }

        lines.push(line)
    }

    return lines
}

interface OpenTurn {
    readonly startedAt: number
    readonly prompt: string
    readonly items: Map<string, TranscriptItem>
}

const itemOf = (event: RunEvent, protect: (text: string) => string): TranscriptItem | undefined => {
    switch (event.type) {
        case 'agent.message': {
            return { type: 'message', text: protect(event.data.text) }
        }

        case 'agent.command.started': {
            return { type: 'command', command: protect(event.data.command) }
        }

        case 'agent.command.ended': {
            const { command, output, exitCode } = event.data

            return {
                type: 'command',
                command: protect(command),
                ...(output !== undefined && { output: shortenOutput(protect(output)) }),
                ...(exitCode !== undefined && { exitCode }),
            }
        }

        case 'agent.files.changed': {
            const { changes, outcome } = event.data

            return {
                type: 'edit',
                changes: changes.map(({ path, kind }) => ({ path: protect(path), kind })),
                outcome,
            }
        }

        default: {
            return undefined
        }
    }
}

export const makeTranscriber = (command: string, protect: (text: string) => string) => {
    const open = new Map<string, OpenTurn>()

    const observe = (source: EventSource, event: RunEvent, now: number) => {
        if (source.turn === undefined) {
            return
        }

        if (event.type === 'turn.started') {
            open.set(source.turn, { startedAt: now, prompt: protect(event.data.prompt ?? ''), items: new Map() })

            return
        }

        const turn = open.get(source.turn)
        const item = itemOf(event, protect)

        if (turn === undefined || item === undefined) {
            return
        }

        const key =
            event.type === 'agent.command.started' || event.type === 'agent.command.ended'
                ? `command ${event.data.itemId}`
                : `item ${turn.items.size}`
        turn.items.set(key, item)
    }

    const take = (source: EventSource, event: RunEvent, note: RunNote) => {
        const { turn: key, workItem, stage, step } = source
        const turn = key === undefined ? undefined : open.get(key)

        if (key === undefined || turn === undefined || workItem === undefined || event.type !== 'turn.ended') {
            return
        }

        open.delete(key)

        const label = source.turnLabel ?? source.reviewer
        const model = stage === undefined ? undefined : note.models?.[stage]
        const { outcome, reason, durationMs } = event.data
        const items = withinLimit(turn.items.values().toArray())
        const omittedItems = turn.items.size - items.length
        const header: Transcript['header'] = {
            command,
            ...(note.workflow !== undefined && { workflow: protect(note.workflow) }),
            ...(note.base !== undefined && { base: note.base }),
            ...(stage !== undefined && { stage: protect(stage) }),
            ...(step !== undefined && { step: protect(step) }),
            ...(label !== undefined && { label: protect(label) }),
            ...(model !== undefined && { model: protect(model) }),
            startedAt: new Date(turn.startedAt).toISOString(),
            durationMs,
            outcome,
            ...(reason !== undefined && { reason }),
            prompt: turn.prompt,
            ...(omittedItems > 0 && { omittedItems }),
        }

        return { id: workItem, text: [JSON.stringify(header), ...items].join('\n') + '\n' }
    }

    return { observe, take }
}

export const addTranscript = (repository: string, id: string, text: string) =>
    Effect.flatMap(TranscriptStore, (store) =>
        Effect.gen(function* () {
            yield* (yield* Transcripts).add(id, text)
        }).pipe(Effect.provide(store(repository))),
    )
