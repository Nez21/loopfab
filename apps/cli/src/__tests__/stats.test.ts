import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { Telemetry } from '@loopfab/contracts'
import { makeGitTelemetry } from '@loopfab/state-gitref'
import { Effect, Layer, Option } from 'effect'

import { showStats } from '../stats.ts'
import { TelemetryStore, encodeEntry } from '../telemetry.ts'
import type { TelemetryEntry } from '../telemetry.ts'

import { repositoryFixture, temporaryDirectory } from './fixture.ts'

const MAIN = join(import.meta.dirname, '..', 'main.ts')
const USAGE = { input: 1000, cachedInput: 600, output: 200, reasoningOutput: 50 }

const entry = (overrides: Partial<TelemetryEntry> = {}): TelemetryEntry => ({
    command: 'run',
    workflow: 'feature',
    base: 'a'.repeat(40),
    configDigest: 'b'.repeat(40),
    startedAt: '2026-12-25T10:00:00.000Z',
    durationMs: 90_000,
    exitCode: 0,
    outcome: 'done',
    turns: [],
    checks: [],
    ...overrides,
})

const buildTurn = (label?: string) => ({
    stage: 'build',
    step: 'build',
    ...(label !== undefined && { label }),
    startedAt: '2026-12-25T10:00:01.000Z',
    model: 'gpt-test',
    durationMs: 30_000,
    outcome: 'succeeded',
    usage: USAGE,
})

const reviewTurn = (model: string) => ({ ...buildTurn(), stage: 'review', step: 'review', model })

const memory = (logs: Record<string, { readonly at: number; readonly lines: readonly string[] }>) => () =>
    Layer.succeed(Telemetry, {
        append: () => Effect.void,
        read: (id) => Effect.succeed(Option.fromNullishOr(logs[id]?.lines)),
        list: Effect.succeed(Object.entries(logs).map(([id, { at }]) => ({ id, appendedAt: at }))),
    })

const stats = (context: Parameters<typeof repositoryFixture>[0], logs: Parameters<typeof memory>[0], id?: string) =>
    showStats(repositoryFixture(context).repository, Option.fromNullishOr(id), false).pipe(
        Effect.provideService(TelemetryStore, memory(logs)),
    )

describe('loopfab stats', () => {
    it.effect('lists work items latest first with their totals', (context) =>
        Effect.gen(function* () {
            const { lines } = yield* stats(context, {
                b: { at: 1000, lines: [encodeEntry(entry({ exitCode: 4, turns: [buildTurn()] }))] },
                a: {
                    at: 2000,
                    lines: [encodeEntry(entry()), encodeEntry(entry({ turns: [buildTurn(), buildTurn()] }))],
                },
            })

            expect(lines).toEqual([
                'a\t2 invocations\t2 turns\tin 2000\tcached 1200\tout 400\tturn time 1m00s\trun time 3m00s\tlast exit 0',
                'b\t1 invocations\t1 turns\tin 1000\tcached 600\tout 200\tturn time 30s\trun time 1m30s\tlast exit 4',
            ])
        }),
    )

    it.effect('says when nothing is recorded', (context) =>
        Effect.gen(function* () {
            expect((yield* stats(context, {})).lines).toEqual(['no telemetry recorded'])
        }),
    )

    it.effect('shows each invocation and the turns of each stage and step', (context) =>
        Effect.gen(function* () {
            const repaired = entry({
                turns: [buildTurn(), buildTurn('repair 1')],
                checks: [
                    { stage: 'build', step: 'build', name: 'build-check', durationMs: 2000, outcome: 'failed' },
                    { stage: 'build', step: 'build', name: 'build-check', durationMs: 2000, outcome: 'succeeded' },
                ],
            })
            const { lines } = yield* stats(
                context,
                { 'fix-widget': { at: 1, lines: [encodeEntry(repaired)] } },
                'fix-widget',
            )

            expect(lines).toEqual([
                'invocations',
                '  2026-12-25T10:00:00.000Z\trun feature\texit 0\t1m30s',
                'steps',
                '  build\tbuild\tmodels gpt-test\t2 turns\tin 2000\tcached 1200\tout 400\tturn time 1m00s\t2 checks\tcheck time 4s',
                'total\t2 turns\tin 2000\tcached 1200\tout 400\tturn time 1m00s\t2 checks\tcheck time 4s',
                'models\tgpt-test',
                `configs\t${'b'.repeat(40)}`,
            ])
        }),
    )

    it.effect('names every model a step ran with', (context) =>
        Effect.gen(function* () {
            const lines = ['model-a', 'model-b'].map((model) => encodeEntry(entry({ turns: [reviewTurn(model)] })))
            const shown = yield* stats(context, { 'fix-widget': { at: 1, lines } }, 'fix-widget')

            expect(shown.lines.find((line) => line.startsWith('  review'))).toContain(
                'models model-a, model-b\t2 turns',
            )
        }),
    )

    it.effect('shows unknown tokens rather than zero when no turn reported usage', (context) =>
        Effect.gen(function* () {
            const { usage: _usage, ...turn } = buildTurn()
            const { lines } = yield* stats(
                context,
                { 'fix-widget': { at: 1, lines: [encodeEntry(entry({ turns: [turn] }))] } },
                'fix-widget',
            )

            expect(lines.find((line) => line.startsWith('total'))).toBe(
                'total\t1 turns\ttokens ?\tturn time 30s\t0 checks\tcheck time 0ms',
            )
        }),
    )

    it.effect('shows zero tokens for a step without agent turns', (context) =>
        Effect.gen(function* () {
            const archived = entry({
                checks: [
                    { stage: 'archive', step: 'archive', name: 'archive', durationMs: 1000, outcome: 'succeeded' },
                ],
            })
            const { lines } = yield* stats(
                context,
                { 'fix-widget': { at: 1, lines: [encodeEntry(archived)] } },
                'fix-widget',
            )

            expect(lines.find((line) => line.startsWith('  archive'))).toBe(
                '  archive\tarchive\tmodels -\t0 turns\tin 0\tcached 0\tout 0\tturn time 0ms\t1 checks\tcheck time 1s',
            )
        }),
    )

    it.effect('skips entries it cannot decode with a warning', (context) =>
        Effect.gen(function* () {
            const { lines, warnings } = yield* stats(
                context,
                { 'fix-widget': { at: 1, lines: ['{"command":1}', encodeEntry(entry())] } },
                'fix-widget',
            )

            expect(warnings).toEqual(['warning: skipped 1 unreadable telemetry entries of fix-widget'])
            expect(lines.filter((line) => line.startsWith('  2026'))).toHaveLength(1)
        }),
    )
})

const appendAll = (repository: string, id: string, entries: readonly TelemetryEntry[]) =>
    Effect.runPromise(
        Effect.gen(function* () {
            const telemetry = yield* Telemetry

            for (const value of entries) {
                yield* telemetry.append(id, encodeEntry(value))
            }
        }).pipe(Effect.provide(makeGitTelemetry(repository))),
    )

const statsCommand = (cwd: string, ...args: string[]) =>
    spawnSync('node', [MAIN, 'stats', ...args], { cwd, encoding: 'utf8' })

describe('loopfab stats command', () => {
    it('prints the stored entries as JSON Lines', async (context) => {
        const { repository } = repositoryFixture(context)
        const entries = [entry({ exitCode: 4 }), entry(), entry({ command: 'review' })]
        await appendAll(repository, 'fix-widget', entries)

        const result = statsCommand(repository, 'fix-widget', '--json')

        expect(result.status).toBe(0)
        expect(
            result.stdout
                .trimEnd()
                .split('\n')
                .map((line) => JSON.parse(line)),
        ).toEqual(entries)
    })

    it('exits 1 for a work item without telemetry', (context) => {
        const { repository } = repositoryFixture(context)
        const result = statsCommand(repository, 'missing')

        expect(result.status).toBe(1)
        expect(result.stderr).toContain('no telemetry recorded for missing')
        expect(result.stdout).toBe('')
    })

    it('exits 2 outside a Git repository', (context) => {
        const result = statsCommand(temporaryDirectory(context))

        expect(result.status).toBe(2)
        expect(result.stderr).toContain('not inside a Git repository')
    })

    it('refuses --json without a work item ID', (context) => {
        const result = statsCommand(repositoryFixture(context).repository, '--json')

        expect(result.status).toBe(2)
    })
})
