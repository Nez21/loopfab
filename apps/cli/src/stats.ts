import { Scores, Telemetry } from '@loopfab/contracts'
import type { ScoresError, TelemetryError } from '@loopfab/contracts'
import { Effect, Option, Schema } from 'effect'

import { Refused } from './errors.ts'
import { escapeDisplay } from './output.ts'
import { ScoreStore, decodeScore, isPassing } from './scores.ts'
import type { ScoreEntry } from './scores.ts'
import { repositoryOf } from './status.ts'
import { TelemetryStore, decodeEntry } from './telemetry.ts'
import type { TelemetryEntry } from './telemetry.ts'

class NoTelemetry extends Schema.TaggedError<NoTelemetry>()('NoTelemetry', {
    id: Schema.String,
}) {}

interface StatsResult {
    readonly lines: readonly string[]
    readonly warnings: readonly string[]
}

type Turn = TelemetryEntry['turns'][number]
type Check = TelemetryEntry['checks'][number]

const unreadable = (failure: TelemetryError) =>
    new Refused({ reason: `cannot read telemetry: ${failure.detail ?? failure.operation}` })

export const formatDuration = (ms: number) => {
    if (ms < 1000) {
        return `${ms}ms`
    }

    const seconds = Math.round(ms / 1000)

    if (seconds < 60) {
        return `${seconds}s`
    }

    const minutes = Math.floor(seconds / 60)

    if (minutes < 60) {
        return `${minutes}m${String(seconds % 60).padStart(2, '0')}s`
    }

    return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}m`
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

const tokens = (turns: readonly Turn[]) => {
    const reported = turns.flatMap((turn) => (turn.usage === undefined ? [] : [turn.usage]))

    if (turns.length > 0 && reported.length === 0) {
        return 'tokens ?'
    }

    const input = sum(reported.map((usage) => usage.input))
    const cached = sum(reported.map((usage) => usage.cachedInput))
    const output = sum(reported.map((usage) => usage.output))

    return `in ${input}\tcached ${cached}\tout ${output}`
}

const unique = (values: readonly string[]) => [...new Set(values)]

const modelsOf = (turns: readonly Turn[]) =>
    turns.length === 0 ? '-' : unique(turns.map((turn) => turn.model ?? '?')).join(', ')

const turnTime = (turns: readonly Turn[]) => `turn time ${formatDuration(sum(turns.map((turn) => turn.durationMs)))}`

const checkPart = (checks: readonly Check[]) =>
    `${checks.length} checks\tcheck time ${formatDuration(sum(checks.map((check) => check.durationMs)))}`

const decodeAll = (id: string, lines: readonly string[]) => {
    const entries = lines.flatMap((line) => Option.toArray(decodeEntry(line)))
    const skipped = lines.length - entries.length
    const warnings = skipped === 0 ? [] : [`warning: skipped ${skipped} unreadable telemetry entries of ${id}`]

    return { entries, warnings }
}

const listLogs = Effect.gen(function* () {
    const telemetry = yield* Telemetry
    const logs = yield* telemetry.list.pipe(Effect.mapError(unreadable))

    if (logs.length === 0) {
        return { lines: ['no telemetry recorded'], warnings: [] } satisfies StatsResult
    }

    const lines: string[] = []
    const warnings: string[] = []

    const latestFirst = logs.toSorted((left, right) => right.appendedAt - left.appendedAt)

    for (const log of latestFirst) {
        const stored = yield* telemetry.read(log.id).pipe(Effect.mapError(unreadable))
        const decoded = decodeAll(
            log.id,
            Option.getOrElse(stored, () => []),
        )
        const { entries } = decoded
        const turns = entries.flatMap((entry) => entry.turns)
        const latest = entries.at(-1)

        warnings.push(...decoded.warnings)
        lines.push(
            [
                log.id,
                `${entries.length} invocations`,
                `${turns.length} turns`,
                tokens(turns),
                turnTime(turns),
                `run time ${formatDuration(sum(entries.map((entry) => entry.durationMs)))}`,
                `last exit ${latest === undefined ? '?' : latest.exitCode}`,
            ].join('\t'),
        )
    }

    return { lines, warnings } satisfies StatsResult
})

const invocationLine = (entry: TelemetryEntry) =>
    [
        entry.startedAt,
        entry.workflow === undefined ? entry.command : `${entry.command} ${entry.workflow}`,
        `exit ${entry.exitCode}`,
        formatDuration(entry.durationMs),
    ].join('\t')

const stepLines = (entries: readonly TelemetryEntry[]) => {
    const groups = new Map<string, { turns: Turn[]; checks: Check[] }>()

    const groupOf = (item: { readonly stage?: string; readonly step?: string }) => {
        const key = `${item.stage ?? '-'}\t${item.step ?? '-'}`
        const group = groups.get(key) ?? { turns: [], checks: [] }
        groups.set(key, group)

        return group
    }

    for (const entry of entries) {
        for (const turn of entry.turns) {
            groupOf(turn).turns.push(turn)
        }

        for (const check of entry.checks) {
            groupOf(check).checks.push(check)
        }
    }

    return [...groups].map(([key, { turns, checks }]) =>
        [
            key,
            `models ${modelsOf(turns)}`,
            `${turns.length} turns`,
            tokens(turns),
            turnTime(turns),
            checkPart(checks),
        ].join('\t'),
    )
}

const cannotReadScores = (failure: ScoresError) =>
    new Refused({ reason: `cannot read scores: ${failure.detail ?? failure.operation}` })

const scoreLines = (entries: readonly ScoreEntry[]) =>
    Map.groupBy(entries, ({ scorer, version, model, commit }) => JSON.stringify([scorer, version, model, commit]))
        .values()
        .map((group) => {
            const latest = group.at(-1)!
            const mean = sum(group.map(({ score }) => score)) / group.length

            return [
                latest.scorer,
                `version ${latest.version.slice(0, 12)}`,
                `model ${latest.model}`,
                `commit ${latest.commit.slice(0, 12)}`,
                `${group.length} scores`,
                `mean ${mean.toFixed(2)}`,
                `${group.filter((entry) => isPassing(entry)).length} passed`,
                `latest ${latest.label}`,
            ]
                .map((field) => escapeDisplay(field))
                .join('\t')
        })
        .toArray()

const scoreSection = (repository: string, id: string) =>
    Effect.gen(function* () {
        const store = yield* ScoreStore
        const stored = yield* Effect.flatMap(Scores, (scores) => scores.read(id)).pipe(
            Effect.provide(store(repository)),
            Effect.mapError(cannotReadScores),
        )
        const lines = Option.getOrElse(stored, () => [])
        const entries = lines.flatMap((line) => Option.toArray(decodeScore(line)))
        const skipped = lines.length - entries.length

        return {
            lines: entries.length === 0 ? [] : ['scores', ...scoreLines(entries).map((line) => '  ' + line)],
            warnings: skipped === 0 ? [] : [`warning: skipped ${skipped} unreadable scores of ${id}`],
        } satisfies StatsResult
    })

const showLog = (repository: string, id: string, isJson: boolean) =>
    Effect.gen(function* () {
        const telemetry = yield* Telemetry
        const stored = yield* telemetry.read(id).pipe(Effect.mapError(unreadable))

        if (Option.isNone(stored)) {
            return yield* new NoTelemetry({ id })
        }

        if (isJson) {
            return { lines: stored.value, warnings: [] } satisfies StatsResult
        }

        const { entries, warnings } = decodeAll(id, stored.value)
        const scores = yield* scoreSection(repository, id)
        const turns = entries.flatMap((entry) => entry.turns)
        const checks = entries.flatMap((entry) => entry.checks)
        const configs = unique(
            entries.map((entry) => (entry.configDigest === undefined ? '?' : (entry.configDigest ?? 'none'))),
        )

        return {
            lines: [
                'invocations',
                ...entries.map((entry) => '  ' + invocationLine(entry)),
                'steps',
                ...stepLines(entries).map((line) => '  ' + line),
                ['total', `${turns.length} turns`, tokens(turns), turnTime(turns), checkPart(checks)].join('\t'),
                `models\t${modelsOf(turns)}`,
                `configs\t${configs.join(', ')}`,
                ...scores.lines,
            ],
            warnings: [...warnings, ...scores.warnings],
        } satisfies StatsResult
    })

export const showStats = Effect.fn('cli.stats')(function* (cwd: string, id: Option.Option<string>, isJson: boolean) {
    const repository = yield* repositoryOf(cwd)
    const store = yield* TelemetryStore

    return yield* Option.match(id, {
        onNone: () => listLogs,
        onSome: (value) => showLog(repository, value, isJson),
    }).pipe(Effect.provide(store(repository)))
})
