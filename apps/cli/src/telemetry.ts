import { Telemetry } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
import { makeGitTelemetry } from '@loopfab/state-gitref'
import { Context, Effect, Schema } from 'effect'
import type { Layer } from 'effect'

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const Usage = Schema.Struct({
    input: Count,
    cachedInput: Count,
    cacheWriteInput: Schema.optionalKey(Count),
    output: Count,
    reasoningOutput: Count,
})

const Place = {
    stage: Schema.optionalKey(Schema.String),
    step: Schema.optionalKey(Schema.String),
}

const TurnEntry = Schema.Struct({
    ...Place,
    label: Schema.optionalKey(Schema.String),
    model: Schema.optionalKey(Schema.String),
    startedAt: Schema.String,
    durationMs: Count,
    outcome: Schema.String,
    reason: Schema.optionalKey(Schema.String),
    usage: Schema.optionalKey(Usage),
})

const CheckEntry = Schema.Struct({
    ...Place,
    name: Schema.String,
    durationMs: Count,
    outcome: Schema.String,
})

export const TelemetryEntry = Schema.Struct({
    command: Schema.String,
    workflow: Schema.optionalKey(Schema.String),
    base: Schema.optionalKey(Schema.String),
    configDigest: Schema.optionalKey(Schema.NullOr(Schema.String)),
    startedAt: Schema.String,
    durationMs: Count,
    exitCode: Schema.Int,
    outcome: Schema.String,
    turns: Schema.Array(TurnEntry),
    checks: Schema.Array(CheckEntry),
})
export type TelemetryEntry = typeof TelemetryEntry.Type

export const encodeEntry = (entry: TelemetryEntry) => JSON.stringify(Schema.encodeSync(TelemetryEntry)(entry))
export const decodeEntry = Schema.decodeUnknownOption(Schema.fromJsonString(TelemetryEntry), {
    onExcessProperty: 'error',
})

/**
What the invocation learns outside the event stream: preflight, settings and the workflow runner fill it.
*/
export interface RunNote {
    repository?: string
    base?: string
    configDigest?: string | null
    workflow?: string
    keepsTranscripts?: boolean
    models?: Readonly<Record<string, string>>
}

export const RunNoteCell = Context.Reference<RunNote>('@loopfab/cli/RunNote', { defaultValue: () => ({}) })

export const noteRun = (patch: RunNote) =>
    Effect.flatMap(RunNoteCell, (cell) =>
        Effect.sync(() => {
            Object.assign(cell, patch)
        }),
    )

export const noteModel = (stage: string, model: string) =>
    Effect.flatMap(RunNoteCell, (cell) =>
        Effect.sync(() => {
            cell.models = { ...cell.models, [stage]: model }
        }),
    )

export const TelemetryStore = Context.Reference<(repository: string) => Layer.Layer<Telemetry>>(
    '@loopfab/cli/TelemetryStore',
    { defaultValue: () => makeGitTelemetry },
)

const iso = (millis: number) => new Date(millis).toISOString()

const placeOf = (source: EventSource) => ({
    ...(source.stage !== undefined && { stage: source.stage }),
    ...(source.step !== undefined && { step: source.step }),
})

export const makeRecorder = (command: string, startedAt: number) => {
    let workItem: string | undefined
    let hasStage = false
    const turnStarts = new Map<string, number>()
    const turns: (typeof TurnEntry.Type)[] = []
    const checks: (typeof CheckEntry.Type)[] = []

    const observe = (source: EventSource, event: RunEvent, now: number) => {
        switch (event.type) {
            case 'stage.started': {
                hasStage = true
                workItem ??= source.workItem
                break
            }

            case 'turn.started': {
                if (source.turn !== undefined) {
                    turnStarts.set(source.turn, now)
                }

                break
            }

            case 'turn.ended': {
                const { outcome, reason, durationMs, usage } = event.data
                const label = source.turnLabel ?? source.reviewer
                const started = source.turn === undefined ? undefined : turnStarts.get(source.turn)

                turns.push({
                    ...placeOf(source),
                    ...(label !== undefined && { label }),
                    startedAt: iso(started ?? now - durationMs),
                    durationMs,
                    outcome,
                    ...(reason !== undefined && { reason }),
                    ...(usage !== undefined && { usage }),
                })

                break
            }

            case 'check.ended': {
                const { name, outcome, durationMs } = event.data
                checks.push({ ...placeOf(source), name, durationMs, outcome })

                break
            }
        }
    }

    const finish = (
        note: RunNote,
        result: { readonly exitCode: number; readonly outcome: string; readonly workItem?: string },
        now: number,
    ): { readonly id: string; readonly entry: TelemetryEntry } | undefined => {
        const id = workItem ?? result.workItem

        if (!hasStage || id === undefined) {
            return undefined
        }

        return {
            id,
            entry: {
                command,
                ...(note.workflow !== undefined && { workflow: note.workflow }),
                ...(note.base !== undefined && { base: note.base }),
                ...(note.configDigest !== undefined && { configDigest: note.configDigest }),
                startedAt: iso(startedAt),
                durationMs: Math.max(0, Math.round(now - startedAt)),
                exitCode: result.exitCode,
                outcome: result.outcome,
                turns: turns.map((turn) => {
                    const model = turn.stage === undefined ? undefined : note.models?.[turn.stage]

                    return { ...turn, ...(model !== undefined && { model }) }
                }),
                checks: [...checks],
            },
        }
    }

    return { observe, finish }
}

export const appendEntry = (repository: string, id: string, entry: TelemetryEntry) =>
    Effect.flatMap(TelemetryStore, (store) =>
        Effect.gen(function* () {
            const telemetry = yield* Telemetry
            yield* telemetry.append(id, encodeEntry(entry))
        }).pipe(Effect.provide(store(repository))),
    )
