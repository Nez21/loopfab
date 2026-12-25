import { Benchmarks } from '@loopfab/contracts'
import { makeGitBenchmarks } from '@loopfab/state-gitref'
import { Effect, Option, Schema } from 'effect'

import type { Benchmark, BenchmarkVariant, BenchmarkTask } from './benchmarks.ts'
import { Count } from './config-fields.ts'
import { Refused } from './errors.ts'
import { formatDuration } from './stats.ts'

const Tally = Schema.Struct({ turns: Count, input: Count, cachedInput: Count, output: Count })

const TrialResult = Schema.Struct({
    trial: Schema.String,
    finishedAt: Schema.String,
    task: Schema.String,
    configuration: Schema.String,
    version: Schema.String,
    commit: Schema.optionalKey(Schema.String),
    solved: Schema.Boolean,
    outcome: Schema.String,
    scores: Schema.Array(
        Schema.Struct({
            scorer: Schema.String,
            label: Schema.String,
            score: Schema.Number,
            passingScore: Schema.Number,
            reason: Schema.String,
        }),
    ),
    notScored: Schema.Array(Schema.Struct({ scorer: Schema.String, reason: Schema.String })),
    durationMs: Count,
    usage: Tally,
    judging: Tally,
})
export type TrialResult = typeof TrialResult.Type
export type Tally = typeof Tally.Type

export interface PlannedTrial {
    readonly task: BenchmarkTask
    readonly variant: BenchmarkVariant
    readonly number: number
}

interface StoredResults {
    readonly lines: readonly string[]
    readonly results: readonly TrialResult[]
}

const decodeResult = Schema.decodeUnknownOption(Schema.fromJsonString(TrialResult), { onExcessProperty: 'error' })

export const readResults = ({ repository, suite }: Benchmark) =>
    Effect.gen(function* () {
        const lines = Option.getOrElse(yield* (yield* Benchmarks).read(suite), (): readonly string[] => [])

        return { lines, results: lines.flatMap((line) => Option.toArray(decodeResult(line))) } satisfies StoredResults
    }).pipe(
        Effect.provide(makeGitBenchmarks(repository)),
        Effect.mapError(
            (error) =>
                new Refused({ reason: `cannot read the results of ${suite}: ${error.detail ?? error.operation}` }),
        ),
    )

export const appendResult = ({ repository, suite }: Benchmark, result: TrialResult) =>
    Effect.gen(function* () {
        yield* (yield* Benchmarks).append(suite, JSON.stringify(result))
    }).pipe(Effect.provide(makeGitBenchmarks(repository)))

const currentResults = (
    benchmark: Benchmark,
    results: readonly TrialResult[],
    task: BenchmarkTask,
    variant: BenchmarkVariant,
) => {
    const version = benchmark.versionOf(task, variant)

    return results
        .filter(
            (result) =>
                result.task === task.name && result.configuration === variant.name && result.version === version,
        )
        .slice(0, benchmark.trials)
}

export const missingTrials = (benchmark: Benchmark, results: readonly TrialResult[]): readonly PlannedTrial[] =>
    Array.from({ length: benchmark.trials }, (_, index) => index + 1).flatMap((number) =>
        benchmark.tasks.flatMap((task) =>
            benchmark.configurations
                .filter((variant) => currentResults(benchmark, results, task, variant).length < number)
                .map((variant) => ({ task, variant, number })),
        ),
    )

const NUMBER = new Intl.NumberFormat('en-US')

export const formatCount = (count: number) => NUMBER.format(Math.round(count))

const mean = (values: readonly number[]) => values.reduce((total, value) => total + value, 0) / values.length

const count = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? '' : 's'}`

const headerLine = ({ suite, tasks, configurations, trials }: Benchmark) =>
    `suite ${suite}: ${count(tasks.length, 'task')}, ${count(configurations.length, 'configuration')}, ${count(trials, 'trial')} each`

const alignColumns = (rows: readonly (readonly string[])[]) =>
    rows.map((row) =>
        row
            .map((cell, column) => cell.padEnd(Math.max(...rows.map((other) => other[column]?.length ?? 0))))
            .join('  ')
            .trimEnd(),
    )

const solvedPart = (results: readonly TrialResult[]) =>
    `${results.filter(({ solved }) => solved).length}/${results.length}`

const variantRow = (benchmark: Benchmark, name: string, results: readonly TrialResult[]) => {
    const scores = benchmark.scorers.map((scorer) => {
        const values = results.flatMap((result) =>
            result.scores.filter((score) => score.scorer === scorer).map(({ score }) => score),
        )

        return values.length === 0 ? '-' : `${mean(values).toFixed(2)} (${values.length})`
    })
    const averages =
        results.length === 0
            ? ['-', '-', '-', '-']
            : [
                  formatCount(mean(results.map(({ usage }) => usage.input + usage.output))),
                  formatCount(mean(results.map(({ usage }) => usage.cachedInput))),
                  mean(results.map(({ usage }) => usage.turns)).toFixed(1),
                  formatDuration(Math.round(mean(results.map(({ durationMs }) => durationMs)))),
              ]

    return [name, solvedPart(results), ...scores, ...averages]
}

export const comparisonLines = (benchmark: Benchmark, results: readonly TrialResult[]): readonly string[] => {
    const { tasks, configurations, trials, scorers } = benchmark
    const cells = configurations.map((variant) => ({
        name: variant.name,
        byTask: tasks.map((task) => currentResults(benchmark, results, task, variant)),
    }))
    const missing = cells
        .map(({ name, byTask }) => ({ name, amount: tasks.length * trials - byTask.flat().length }))
        .filter(({ amount }) => amount > 0)
        .map(({ name, amount }) => `missing: ${count(amount, 'trial')} of ${name}`)

    if (cells.every(({ byTask }) => byTask.flat().length === 0)) {
        return [headerLine(benchmark), 'no results']
    }

    return [
        headerLine(benchmark),
        '',
        ...alignColumns([
            ['configuration', 'solved', ...scorers, 'tokens', 'cached', 'turns', 'time'],
            ...cells.map(({ name, byTask }) => variantRow(benchmark, name, byTask.flat())),
        ]),
        '',
        ...alignColumns([
            ['task', ...configurations.map(({ name }) => name)],
            ...tasks.map((task, index) => [task.name, ...cells.map(({ byTask }) => solvedPart(byTask[index] ?? []))]),
        ]),
        ...(missing.length === 0 ? [] : ['', ...missing]),
    ]
}

export const planLines = (benchmark: Benchmark, results: readonly TrialResult[], maxTokens: number) => {
    const missing = missingTrials(benchmark, results)

    return [
        headerLine(benchmark),
        ...alignColumns(
            benchmark.tasks.flatMap((task) =>
                benchmark.configurations.map((variant) => {
                    const stored = currentResults(benchmark, results, task, variant).length

                    return [task.name, variant.name, `${stored} stored`, `${benchmark.trials - stored} missing`]
                }),
            ),
        ),
        `${count(missing.length, 'missing trial')}, limit ${formatCount(maxTokens)} tokens`,
    ]
}
