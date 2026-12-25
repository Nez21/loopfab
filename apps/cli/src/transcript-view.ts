import { Transcripts } from '@loopfab/contracts'
import type { TranscriptError } from '@loopfab/contracts'
import { Effect, Option, Schema } from 'effect'

import { Refused } from './errors.ts'
import { escapeDisplay } from './output.ts'
import { formatDuration } from './stats.ts'
import { repositoryOf } from './status.ts'
import { TranscriptStore, decodeTranscript } from './transcripts.ts'
import type { Transcript } from './transcripts.ts'

class NoTranscript extends Schema.TaggedError<NoTranscript>()('NoTranscript', { reason: Schema.String }) {}

const unreadable = (failure: TranscriptError) =>
    new Refused({ reason: `cannot read transcripts: ${failure.detail ?? failure.operation}` })

const turnLine = (number: number, { header }: Transcript) =>
    [
        String(number),
        header.startedAt,
        header.stage ?? '-',
        header.step ?? '-',
        header.label ?? '-',
        header.model ?? '?',
        header.outcome,
        formatDuration(header.durationMs),
    ]
        .map((field) => escapeDisplay(field))
        .join('\t')

const block = (text: string, indent: string) =>
    escapeDisplay(text.replace(/\n$/, ''))
        .split('\n')
        .map((line) => indent + line)

const itemLines = (item: Transcript['items'][number]) => {
    if (item.type === 'message') {
        return ['', 'message', ...block(item.text, '  ')]
    }

    if (item.type === 'edit') {
        return [
            '',
            item.outcome === 'failed' ? 'edit (failed)' : 'edit',
            ...item.changes.flatMap(({ path, kind }) => block(`${kind} ${path}`, '  ')),
        ]
    }

    return [
        '',
        item.exitCode === undefined ? 'command' : `command (exit ${item.exitCode})`,
        ...block(item.command, '  $ '),
        ...(item.output ? block(item.output, '  ') : []),
    ]
}

const opened = Effect.map(Transcripts, (transcripts) => ({
    list: (id: string) => transcripts.list(id).pipe(Effect.mapError(unreadable)),
    read: (id: string, number: number) => transcripts.read(id, number).pipe(Effect.mapError(unreadable)),
}))

const listTurns = (id: string) =>
    Effect.gen(function* () {
        const transcripts = yield* opened
        const numbers = yield* transcripts.list(id)

        if (numbers.length === 0) {
            return yield* new NoTranscript({ reason: `no transcripts recorded for ${id}` })
        }

        const lines = yield* Effect.forEach(
            numbers,
            (number) =>
                Effect.map(transcripts.read(id, number), (text) =>
                    Option.match(Option.flatMap(text, decodeTranscript), {
                        onNone: () => `${number}\tunreadable`,
                        onSome: (transcript) => turnLine(number, transcript),
                    }),
                ),
            { concurrency: 8 },
        )

        return lines
    })

const showTurn = (id: string, number: number, isJson: boolean) =>
    Effect.gen(function* () {
        const transcripts = yield* opened
        const stored = yield* transcripts.read(id, number)

        if (Option.isNone(stored)) {
            const numbers = yield* transcripts.list(id)

            return yield* new NoTranscript({
                reason:
                    numbers.length === 0 ? `no transcripts recorded for ${id}` : `no transcript ${number} for ${id}`,
            })
        }

        if (isJson) {
            return stored.value.replace(/\n$/, '').split('\n')
        }

        const transcript = decodeTranscript(stored.value)

        if (Option.isNone(transcript)) {
            return yield* new Refused({ reason: `cannot read transcript ${number} of ${id}` })
        }

        const { header, items } = transcript.value

        return [
            turnLine(number, transcript.value),
            '',
            'prompt',
            ...block(header.prompt, '  '),
            ...items.flatMap((item) => itemLines(item)),
            ...(header.omittedItems === undefined ? [] : ['', `${header.omittedItems} later items were left out`]),
        ]
    })

export const showTranscripts = Effect.fn('cli.transcript')(function* (
    cwd: string,
    id: string,
    number: Option.Option<number>,
    isJson: boolean,
) {
    if (isJson && Option.isNone(number)) {
        return yield* new Refused({ reason: '--json needs a turn number' })
    }

    const repository = yield* repositoryOf(cwd)
    const store = yield* TranscriptStore

    return yield* Option.match(number, {
        onNone: () => listTurns(id),
        onSome: (value) => showTurn(id, value, isJson),
    }).pipe(Effect.provide(store(repository)))
})
