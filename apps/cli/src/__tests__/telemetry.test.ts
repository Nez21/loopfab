import { describe, expect, it } from '@effect/vitest'
import { Telemetry, TelemetryError, reportEvent, reportOperation, withEventSource } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
import { Effect, Layer, Option } from 'effect'

import { runWithOutput } from '../output.ts'
import { TelemetryStore, decodeEntry, noteModel, noteRun } from '../telemetry.ts'

const USAGE = { input: 1200, cachedInput: 800, output: 300, reasoningOutput: 120 }
const BUILD = { workItem: 'fix-widget', stage: 'build', step: 'build' }

const memoryStore = () => {
    const logs = new Map<string, string[]>()
    const layer = Layer.succeed(Telemetry, {
        append: (id, entry) =>
            Effect.sync(() => {
                logs.set(id, [...(logs.get(id) ?? []), entry])
            }),
        read: () => Effect.succeed(Option.none()),
        list: Effect.succeed([]),
    })

    return { logs, store: () => layer }
}

const failingStore = () =>
    Layer.succeed(Telemetry, {
        append: (id) => Effect.fail(new TelemetryError({ operation: 'append', id, detail: 'ref is locked' })),
        read: () => Effect.succeed(Option.none()),
        list: Effect.succeed([]),
    })

const emit = (source: EventSource, event: RunEvent) => withEventSource(reportEvent(event), source)

const turn = (source: EventSource) =>
    Effect.gen(function* () {
        yield* emit(source, { type: 'turn.started', data: {} })
        yield* emit(source, { type: 'turn.ended', data: { outcome: 'succeeded', durationMs: 4000, usage: USAGE } })
    })

const buildCheck = (outcome: string) =>
    emit(BUILD, { type: 'check.ended', data: { name: 'build-check', outcome, durationMs: 900 } })

const noted = noteRun({ repository: '/repo', base: 'a'.repeat(40), configDigest: 'b'.repeat(40) }).pipe(
    Effect.andThen(noteModel('build', 'model-a')),
    Effect.andThen(noteModel('review', 'model-b')),
)

const record = <E>(
    store: (repository: string) => Layer.Layer<Telemetry>,
    run: Effect.Effect<{ readonly outcome: string; readonly exitCode: number; readonly workItem?: string }, E>,
    options: { readonly json?: boolean; readonly lines?: { channel: string; text: string }[] } = {},
) =>
    runWithOutput(
        options.json ?? false,
        'build',
        (channel, text) => Effect.sync(() => void options.lines?.push({ channel, text })),
        () => run.pipe(Effect.orDie),
    ).pipe(Effect.provideService(TelemetryStore, store), Effect.exit)

const entriesOf = (logs: Map<string, string[]>) =>
    (logs.get('fix-widget') ?? []).map((line) => Option.getOrThrow(decodeEntry(line)))

describe('telemetry recording', () => {
    it.effect('records the turns and checks of a repaired build in order', () =>
        Effect.gen(function* () {
            const { logs, store } = memoryStore()
            yield* record(
                store,
                Effect.gen(function* () {
                    yield* noted
                    yield* emit(BUILD, { type: 'stage.started', data: {} })
                    yield* turn({ ...BUILD, turn: 't1' })
                    yield* buildCheck('failed')
                    yield* turn({ ...BUILD, turn: 't2', turnLabel: 'repair 1' })
                    yield* buildCheck('succeeded')

                    return { workItem: 'fix-widget', outcome: 'published', exitCode: 0 }
                }),
            )

            const [entry, ...rest] = entriesOf(logs)

            expect(rest).toEqual([])
            expect(entry).toMatchObject({
                command: 'build',
                base: 'a'.repeat(40),
                configDigest: 'b'.repeat(40),
                exitCode: 0,
                outcome: 'published',
            })
            expect(entry?.turns).toEqual([
                expect.objectContaining({ stage: 'build', step: 'build', durationMs: 4000, usage: USAGE }),
                expect.objectContaining({ stage: 'build', step: 'build', label: 'repair 1', usage: USAGE }),
            ])
            expect(entry?.checks.map(({ name, outcome }) => [name, outcome])).toEqual([
                ['build-check', 'failed'],
                ['build-check', 'succeeded'],
            ])
        }),
    )

    it.effect('records the model of the stage each turn ran in', () =>
        Effect.gen(function* () {
            const { logs, store } = memoryStore()
            yield* record(
                store,
                Effect.gen(function* () {
                    yield* noted
                    yield* emit(BUILD, { type: 'stage.started', data: {} })
                    yield* turn({ ...BUILD, turn: 't1' })
                    yield* turn({ workItem: 'fix-widget', stage: 'review', step: 'review', turn: 't2' })

                    return { workItem: 'fix-widget', outcome: 'done', exitCode: 0 }
                }),
            )

            expect(entriesOf(logs)[0]?.turns.map(({ stage, model }) => [stage, model])).toEqual([
                ['build', 'model-a'],
                ['review', 'model-b'],
            ])
        }),
    )

    it.effect('keeps parallel reviewer turns apart', () =>
        Effect.gen(function* () {
            const { logs, store } = memoryStore()
            const review = { workItem: 'fix-widget', stage: 'review', step: 'review' }
            const other = { ...USAGE, output: 50 }
            yield* record(
                store,
                Effect.gen(function* () {
                    yield* noted
                    yield* emit(review, { type: 'stage.started', data: {} })
                    yield* emit({ ...review, turn: 'a', turnLabel: 'review-g1-r1' }, { type: 'turn.started', data: {} })
                    yield* emit({ ...review, turn: 'b', turnLabel: 'review-g1-r2' }, { type: 'turn.started', data: {} })
                    yield* emit(
                        { ...review, turn: 'b', turnLabel: 'review-g1-r2' },
                        { type: 'turn.ended', data: { outcome: 'succeeded', durationMs: 10, usage: other } },
                    )
                    yield* emit(
                        { ...review, turn: 'a', turnLabel: 'review-g1-r1' },
                        { type: 'turn.ended', data: { outcome: 'succeeded', durationMs: 20, usage: USAGE } },
                    )

                    return { workItem: 'fix-widget', outcome: 'clean', exitCode: 0 }
                }),
            )

            expect(entriesOf(logs)[0]?.turns.map(({ label, usage }) => [label, usage])).toEqual([
                ['review-g1-r2', other],
                ['review-g1-r1', USAGE],
            ])
        }),
    )

    it.effect('records a null config digest for a base without config', () =>
        Effect.gen(function* () {
            const { logs, store } = memoryStore()
            yield* record(
                store,
                Effect.gen(function* () {
                    // oxlint-disable-next-line unicorn/no-null
                    yield* noteRun({ repository: '/repo', base: 'a'.repeat(40), configDigest: null })
                    yield* emit(BUILD, { type: 'stage.started', data: {} })

                    return { workItem: 'fix-widget', outcome: 'published', exitCode: 0 }
                }),
            )

            expect(entriesOf(logs)[0]?.configDigest).toBeNull()
        }),
    )

    it.effect('appends one entry per invocation, so a quota pause and its rerun make two', () =>
        Effect.gen(function* () {
            const { logs, store } = memoryStore()
            const invocation = (exitCode: number, outcome: string) =>
                record(
                    store,
                    Effect.gen(function* () {
                        yield* noted
                        yield* emit(BUILD, { type: 'stage.started', data: {} })

                        return { workItem: 'fix-widget', outcome, exitCode }
                    }),
                )
            yield* invocation(4, 'quota')
            yield* invocation(0, 'published')

            expect(entriesOf(logs).map(({ exitCode }) => exitCode)).toEqual([4, 0])
        }),
    )

    it.effect('records nothing when no stage started', () =>
        Effect.gen(function* () {
            const { logs, store } = memoryStore()
            yield* record(
                store,
                Effect.gen(function* () {
                    yield* noted

                    return { workItem: 'fix-widget', outcome: 'refused', exitCode: 2 }
                }),
            )

            expect(logs.size).toBe(0)
        }),
    )

    it.effect('records what ran before an interruption', () =>
        Effect.gen(function* () {
            const { logs, store } = memoryStore()
            yield* record(
                store,
                Effect.gen(function* () {
                    yield* noted
                    yield* emit(BUILD, { type: 'stage.started', data: {} })
                    yield* withEventSource(
                        reportOperation(
                            Effect.interrupt,
                            { type: 'turn.started', data: {} },
                            (result) => ({ type: 'turn.ended', data: result }),
                            () => ({ outcome: 'succeeded' }),
                        ),
                        { ...BUILD, turn: 't1' },
                    )

                    return { workItem: 'fix-widget', outcome: 'published', exitCode: 0 }
                }),
            )

            const [entry] = entriesOf(logs)

            expect(entry).toMatchObject({ outcome: 'interrupted', exitCode: 130 })
            expect(entry?.turns.map(({ outcome }) => outcome)).toEqual(['interrupted'])
        }),
    )

    it.effect('warns once and keeps the exit code and JSON stdout when the append fails', () =>
        Effect.gen(function* () {
            const lines: { channel: string; text: string }[] = []
            const exit = yield* record(
                failingStore,
                Effect.gen(function* () {
                    yield* noted
                    yield* emit(BUILD, { type: 'stage.started', data: {} })

                    return { workItem: 'fix-widget', outcome: 'published', exitCode: 0 }
                }),
                { json: true, lines },
            )

            const warnings = lines.filter(({ channel }) => channel === 'stderr')

            expect(exit._tag).toBe('Success')
            expect(warnings).toEqual([
                { channel: 'stderr', text: 'warning: cannot record telemetry for fix-widget: ref is locked\n' },
            ])

            const output = lines.filter(({ channel }) => channel === 'stdout')

            for (const { text } of output) {
                expect(() => JSON.parse(text)).not.toThrow()
            }
        }),
    )

    it.effect('stores no message text, command line or output', () =>
        Effect.gen(function* () {
            const { logs, store } = memoryStore()
            const source = { ...BUILD, turn: 't1' }
            yield* record(
                store,
                Effect.gen(function* () {
                    yield* noted
                    yield* emit(BUILD, { type: 'stage.started', data: {} })
                    yield* emit(source, { type: 'turn.started', data: { prompt: 'private prompt' } })
                    yield* emit(source, { type: 'agent.message', data: { itemId: 'i1', text: 'secret plan' } })
                    yield* emit(source, {
                        type: 'agent.command.ended',
                        data: { itemId: 'i2', command: 'cat notes.txt', output: 'private output', exitCode: 0 },
                    })
                    yield* emit(source, { type: 'turn.ended', data: { outcome: 'succeeded', durationMs: 5 } })

                    return { workItem: 'fix-widget', outcome: 'published', exitCode: 0 }
                }),
            )

            const [line = ''] = logs.get('fix-widget') ?? []

            expect(line).not.toContain('private prompt')
            expect(line).not.toContain('secret plan')
            expect(line).not.toContain('cat notes.txt')
            expect(line).not.toContain('private output')
            expect(Option.getOrThrow(decodeEntry(line)).turns).toHaveLength(1)
        }),
    )
})
