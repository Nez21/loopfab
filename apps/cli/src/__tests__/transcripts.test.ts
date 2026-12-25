import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { TranscriptError, Transcripts, reportEvent, reportOperation, withEventSource } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
import { makeGitTranscripts } from '@loopfab/state-gitref'
import { ConfigProvider, Effect, Layer, Option } from 'effect'

import { loadConfig } from '../config.ts'
import { runWithOutput } from '../output.ts'
import { API_KEY_ENV } from '../request.ts'
import { noteModel, noteRun } from '../telemetry.ts'
import { showTranscripts } from '../transcript-view.ts'
import { MAX_ITEMS_BYTES, OUTPUT_EDGE_BYTES, TranscriptStore, decodeTranscript } from '../transcripts.ts'

import { repositoryFixture, temporaryDirectory } from './fixture.ts'

const KEY = 'sk-test-0123456789'
const BUILD = { workItem: 'fix-widget', stage: 'build', step: 'build' }
const FIRST = { ...BUILD, turn: 't1' }

const memoryStore = () => {
    const kept: string[] = []
    const layer = Layer.succeed(Transcripts, {
        add: (_id, transcript) => Effect.sync(() => void kept.push(transcript)),
        list: () => Effect.succeed([]),
        read: () => Effect.succeed(Option.none()),
    })

    return { kept, store: () => layer }
}

const failingStore = () =>
    Layer.succeed(Transcripts, {
        add: (id) => Effect.fail(new TranscriptError({ operation: 'add', id, detail: 'ref is locked' })),
        list: () => Effect.succeed([]),
        read: () => Effect.succeed(Option.none()),
    })

const emit = (source: EventSource, event: RunEvent) => withEventSource(reportEvent(event), source)
const start = (source: EventSource, prompt: string) => emit(source, { type: 'turn.started', data: { prompt } })
const end = (source: EventSource, outcome = 'succeeded') =>
    emit(source, { type: 'turn.ended', data: { outcome, durationMs: 4000 } })
const say = (source: EventSource, text: string) => emit(source, { type: 'agent.message', data: { itemId: 'm', text } })
const ran = (itemId: string, output: string) =>
    emit(FIRST, { type: 'agent.command.ended', data: { itemId, command: 'pnpm test', output, exitCode: 1 } })
const edit = (path: string, outcome: 'applied' | 'failed') =>
    emit(FIRST, {
        type: 'agent.files.changed',
        data: { itemId: 'e', changes: [{ path, kind: 'update' }], outcome },
    })

const reviewer = (turn: string) => ({ ...BUILD, stage: 'review', step: 'review', turn, turnLabel: turn })

const noted = noteRun({ base: 'a'.repeat(40), workflow: 'feature' }).pipe(
    Effect.andThen(noteModel('build', 'model-a')),
    Effect.andThen(noteModel('review', 'model-b')),
)

interface Line {
    readonly channel: string
    readonly text: string
}

const record = <E>(
    store: (repository: string) => Layer.Layer<Transcripts>,
    run: Effect.Effect<unknown, E>,
    options: { readonly json?: boolean; readonly lines?: Line[] } = {},
) =>
    runWithOutput(
        options.json ?? false,
        'build',
        (channel, text) => Effect.sync(() => void options.lines?.push({ channel, text })),
        () =>
            noteRun({ repository: '/repo' }).pipe(
                Effect.andThen(run),
                Effect.as({ workItem: 'fix-widget', outcome: 'published', exitCode: 0 }),
                Effect.orDie,
            ),
    ).pipe(
        Effect.provideService(TranscriptStore, store),
        Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ [API_KEY_ENV]: KEY }))),
        Effect.exit,
    )

const decoded = (kept: readonly string[]) => kept.map((text) => Option.getOrThrow(decodeTranscript(text)))

describe('transcript recording', () => {
    it.effect('keeps each turn of a repaired build with its prompt and activity in order', () =>
        Effect.gen(function* () {
            const { kept, store } = memoryStore()
            const repair = { ...BUILD, turn: 't2', turnLabel: 'repair 1' }
            yield* record(
                store,
                Effect.gen(function* () {
                    yield* noted
                    yield* start(FIRST, 'Build it')
                    yield* say(FIRST, 'Reading')
                    yield* emit(FIRST, { type: 'agent.command.started', data: { itemId: 'c1', command: 'pnpm test' } })
                    yield* say(FIRST, 'Waiting')
                    yield* ran('c1', 'red')
                    yield* end(FIRST)
                    yield* start(repair, 'The check failed: red')
                    yield* end(repair)
                }),
            )
            const [first, second, ...rest] = decoded(kept)

            expect(rest).toEqual([])
            expect(first?.header).toEqual({
                command: 'build',
                workflow: 'feature',
                base: 'a'.repeat(40),
                stage: 'build',
                step: 'build',
                model: 'model-a',
                startedAt: '1970-01-01T00:00:00.000Z',
                durationMs: 4000,
                outcome: 'succeeded',
                prompt: 'Build it',
            })
            expect(first?.items).toEqual([
                { type: 'message', text: 'Reading' },
                { type: 'command', command: 'pnpm test', output: 'red', exitCode: 1 },
                { type: 'message', text: 'Waiting' },
            ])
            expect(second?.header).toMatchObject({ label: 'repair 1', prompt: 'The check failed: red' })
        }),
    )

    it.effect('keeps parallel reviewers apart, with the model of their stage', () =>
        Effect.gen(function* () {
            const { kept, store } = memoryStore()
            yield* record(
                store,
                Effect.gen(function* () {
                    yield* noted
                    yield* start(reviewer('r1'), 'Review a')
                    yield* start(reviewer('r2'), 'Review b')
                    yield* say(reviewer('r1'), 'a is fine')
                    yield* say(reviewer('r2'), 'b is fine')
                    yield* end(reviewer('r2'))
                    yield* end(reviewer('r1'))
                }),
            )

            expect(
                decoded(kept).map(({ header, items }) => [header.label, header.model, header.prompt, items]),
            ).toEqual([
                ['r2', 'model-b', 'Review b', [{ type: 'message', text: 'b is fine' }]],
                ['r1', 'model-b', 'Review a', [{ type: 'message', text: 'a is fine' }]],
            ])
        }),
    )

    it.effect('keeps a turn that hit quota', () =>
        Effect.gen(function* () {
            const { kept, store } = memoryStore()
            yield* record(store, Effect.andThen(start(FIRST, 'Build it'), end(FIRST, 'quota')))

            expect(decoded(kept)[0]?.header.outcome).toBe('quota')
        }),
    )

    it.effect('keeps what an interrupted turn did, including a command that was still running', () =>
        Effect.gen(function* () {
            const { kept, store } = memoryStore()
            yield* record(
                store,
                withEventSource(
                    reportOperation(
                        Effect.andThen(
                            reportEvent({
                                type: 'agent.command.started',
                                data: { itemId: 'c1', command: 'sleep 60' },
                            }),
                            Effect.interrupt,
                        ),
                        { type: 'turn.started', data: { prompt: 'Build it' } },
                        (data) => ({ type: 'turn.ended', data }),
                        () => ({ outcome: 'succeeded' }),
                    ),
                    FIRST,
                ),
            )
            const [turn] = decoded(kept)

            expect(turn?.header.outcome).toBe('interrupted')
            expect(turn?.items).toEqual([{ type: 'command', command: 'sleep 60' }])
        }),
    )

    it.effect('stores a turn before the command goes on', () =>
        Effect.gen(function* () {
            const { kept, store } = memoryStore()
            let storedAfterTurn = 0
            yield* record(
                store,
                Effect.gen(function* () {
                    yield* start(FIRST, 'Build it')
                    yield* end(FIRST)
                    storedAfterTurn = kept.length
                }),
            )

            expect(storedAfterTurn).toBe(1)
        }),
    )

    it.effect('keeps file edits in order with commands and redacts their paths', () =>
        Effect.gen(function* () {
            const { kept, store } = memoryStore()
            yield* record(
                store,
                Effect.gen(function* () {
                    yield* start(FIRST, 'Build it')
                    yield* edit('/work/a.js', 'applied')
                    yield* ran('c1', 'green')
                    yield* edit(`/work/${KEY}.js`, 'failed')
                    yield* end(FIRST)
                }),
            )

            expect(decoded(kept)[0]?.items).toEqual([
                { type: 'edit', changes: [{ path: '/work/a.js', kind: 'update' }], outcome: 'applied' },
                { type: 'command', command: 'pnpm test', output: 'green', exitCode: 1 },
                { type: 'edit', changes: [{ path: '/work/[redacted].js', kind: 'update' }], outcome: 'failed' },
            ])
        }),
    )

    it.effect('redacts the API key in every field, also where long output is cut', () =>
        Effect.gen(function* () {
            const { kept, store } = memoryStore()
            const source = { ...FIRST, step: `step-${KEY}`, turnLabel: `label-${KEY}` }
            const cut = 'x'.repeat(OUTPUT_EDGE_BYTES - 5) + KEY + 'y'.repeat(3 * OUTPUT_EDGE_BYTES)
            yield* record(
                store,
                Effect.gen(function* () {
                    yield* noteRun({ workflow: `flow-${KEY}` })
                    yield* start(source, `Use ${KEY}`)
                    yield* say(source, `The key is ${KEY}`)
                    yield* emit(source, {
                        type: 'agent.command.started',
                        data: { itemId: 'c1', command: `echo ${KEY}` },
                    })
                    yield* emit(source, {
                        type: 'agent.command.ended',
                        data: { itemId: 'c2', command: `curl -H ${KEY}`, output: cut },
                    })
                    yield* end(source)
                }),
            )

            expect(kept[0]).toContain('Use [redacted]')
            expect(kept[0]).toContain('echo [redacted]')
            expect(kept[0]).not.toContain(KEY.slice(0, 5))
        }),
    )

    it.effect('keeps the first and last 16 KiB of long output without splitting a character', () =>
        Effect.gen(function* () {
            const { kept, store } = memoryStore()
            yield* record(
                store,
                Effect.gen(function* () {
                    yield* start(FIRST, 'Build it')
                    yield* ran('exact', 'a'.repeat(2 * OUTPUT_EDGE_BYTES))
                    yield* ran('long', 'a'.repeat(50 * 1024) + 'b'.repeat(50 * 1024))
                    yield* ran('wide', 'x' + 'ế'.repeat(20_000))
                    yield* end(FIRST)
                }),
            )
            const outputs = decoded(kept)[0]?.items.map((item) => (item.type === 'command' ? item.output : undefined))

            expect(outputs?.[0]).toBe('a'.repeat(2 * OUTPUT_EDGE_BYTES))
            expect(outputs?.[1]).toBe(
                `${'a'.repeat(OUTPUT_EDGE_BYTES)}\n[${100 * 1024 - 2 * OUTPUT_EDGE_BYTES} bytes left out]\n${'b'.repeat(OUTPUT_EDGE_BYTES)}`,
            )
            expect(outputs?.[2]).toMatch(/^xế+\n\[\d+ bytes left out\]\nế+$/)
        }),
    )

    it.effect('leaves out the items after 2 MiB and says how many, but keeps the whole prompt', () =>
        Effect.gen(function* () {
            const { kept, store } = memoryStore()
            const prompt = 'p'.repeat(MAX_ITEMS_BYTES + 1)
            yield* record(
                store,
                Effect.gen(function* () {
                    yield* start(FIRST, prompt)
                    yield* say(FIRST, 'm'.repeat(MAX_ITEMS_BYTES - 1000))
                    yield* say(FIRST, 'n'.repeat(1000))
                    yield* say(FIRST, 'short')
                    yield* end(FIRST)
                }),
            )
            const [turn] = decoded(kept)

            expect(turn?.header.prompt).toBe(prompt)
            expect(turn?.items).toHaveLength(1)
            expect(turn?.header.omittedItems).toBe(2)
        }),
    )

    it.effect('warns once and keeps the exit code and stdout when transcripts cannot be stored', () =>
        Effect.gen(function* () {
            const run = Effect.gen(function* () {
                yield* start(FIRST, 'Build it')
                yield* end(FIRST)
                yield* start({ ...FIRST, turn: 't2' }, 'Again')
                yield* end({ ...FIRST, turn: 't2' })
            })
            const failed: Line[] = []
            const stored: Line[] = []
            const exit = yield* record(failingStore, run, { lines: failed })
            yield* record(memoryStore().store, run, { lines: stored })
            const stdout = (lines: readonly Line[]) => lines.filter(({ channel }) => channel === 'stdout')

            expect(exit._tag).toBe('Success')
            expect(failed.filter(({ channel }) => channel === 'stderr')).toEqual([
                { channel: 'stderr', text: 'warning: cannot keep transcripts of fix-widget: ref is locked\n' },
            ])
            expect(stdout(failed)).toEqual(stdout(stored))
        }),
    )

    it.effect.each([[true], [false]])('prints no prompt with json %s', ([json]) =>
        Effect.gen(function* () {
            const lines: Line[] = []
            yield* record(memoryStore().store, Effect.andThen(start(FIRST, 'Build it'), end(FIRST)), { json, lines })
            const text = lines.map((line) => line.text).join('')

            expect(text).toContain('turn.started')
            expect(text).not.toContain('Build it')
            expect(text).not.toContain('prompt')
        }),
    )

    it.live.each([
        ['without a config', undefined, 1],
        ['with a config that does not mention it', 'version: 1\n', 1],
        ['unless the config turns it off', 'version: 1\ntranscripts: false\n', 0],
    ] as const)('stores transcripts %s', ([, config, count], context) => {
        const { repository } = repositoryFixture(context)
        const git = (...args: string[]) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim()

        if (config !== undefined) {
            mkdirSync(join(repository, '.loopfab'), { recursive: true })
            writeFileSync(join(repository, '.loopfab/config.yaml'), config)
            git('add', '.loopfab')
            git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'config')
        }

        return Effect.gen(function* () {
            yield* record(
                makeGitTranscripts,
                Effect.gen(function* () {
                    yield* loadConfig(repository, git('rev-parse', 'HEAD'))
                    yield* start(FIRST, 'Build it')
                    yield* end(FIRST)
                }),
            )

            expect(git('for-each-ref', '--format=%(refname)', 'refs/loopfab/transcripts/')).toBe(
                count === 0 ? '' : 'refs/loopfab/transcripts/fix-widget',
            )
        })
    })
})

const stored = (label: string, prompt: string) =>
    [
        {
            command: 'run',
            stage: 'build',
            step: 'fix',
            label,
            model: 'model-a',
            startedAt: '2026-12-25T10:00:00.000Z',
            durationMs: 30_000,
            outcome: 'succeeded',
            prompt,
            omittedItems: 3,
        },
        { type: 'message', text: 'Done\nreally' },
        { type: 'command', command: 'pnpm test', output: 'ok \u{1B}[31mred\n', exitCode: 0 },
        { type: 'edit', changes: [{ path: '/work/a.js', kind: 'add' }], outcome: 'failed' },
    ]
        .map((line) => JSON.stringify(line))
        .join('\n') + '\n'

const withTranscripts = async (context: Parameters<typeof repositoryFixture>[0]) => {
    const { repository } = repositoryFixture(context)
    const texts = [stored('one', 'First'), stored('two', 'Second'), 'not a transcript\n']
    await Effect.runPromise(
        Effect.gen(function* () {
            const transcripts = yield* Transcripts
            yield* Effect.forEach(texts, (text) => transcripts.add('fix-widget', text), { discard: true })
        }).pipe(Effect.provide(makeGitTranscripts(repository))),
    )

    return repository
}

const show = (repository: string, number?: number) =>
    Effect.runPromise(showTranscripts(repository, 'fix-widget', Option.fromNullishOr(number), false))

const MAIN = join(import.meta.dirname, '..', 'main.ts')
const command = (cwd: string, args: readonly string[], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [MAIN, 'transcript', ...args], {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, ...env },
    })

describe('loopfab transcript', () => {
    it('lists the turns with their number', async (context) => {
        expect(await show(await withTranscripts(context))).toEqual([
            '1\t2026-12-25T10:00:00.000Z\tbuild\tfix\tone\tmodel-a\tsucceeded\t30s',
            '2\t2026-12-25T10:00:00.000Z\tbuild\tfix\ttwo\tmodel-a\tsucceeded\t30s',
            '3\tunreadable',
        ])
    })

    it('prints one turn with control characters escaped', async (context) => {
        expect(await show(await withTranscripts(context), 2)).toEqual([
            '2\t2026-12-25T10:00:00.000Z\tbuild\tfix\ttwo\tmodel-a\tsucceeded\t30s',
            '',
            'prompt',
            '  Second',
            '',
            'message',
            '  Done',
            '  really',
            '',
            'command (exit 0)',
            '  $ pnpm test',
            String.raw`  ok \u{1b}[31mred`,
            '',
            'edit (failed)',
            '  add /work/a.js',
            '',
            '3 later items were left out',
        ])
    })

    it('prints the stored JSON Lines', async (context) => {
        const result = command(await withTranscripts(context), ['fix-widget', '2', '--json'])

        expect(result.status).toBe(0)
        expect(result.stdout).toBe(stored('two', 'Second'))
    })

    it('keeps GitHub Actions from reading output as workflow commands', async (context) => {
        const { repository } = repositoryFixture(context)
        await Effect.runPromise(
            Effect.flatMap(Transcripts, (transcripts) =>
                transcripts.add('fix-widget', stored('one', '::set-env name=A::b')),
            ).pipe(Effect.provide(makeGitTranscripts(repository))),
        )
        const result = command(repository, ['fix-widget', '1'], { GITHUB_ACTIONS: 'true' })

        expect(result.stdout).toContain('|   ::set-env')
    })

    it.for([
        ['an ID without transcripts', ['missing'], 1, 'no transcripts recorded for missing'],
        ['a turn of an ID without transcripts', ['missing', '1'], 1, 'no transcripts recorded for missing'],
        ['an unknown number', ['fix-widget', '9'], 1, 'no transcript 9 for fix-widget'],
        ['--json without a number', ['fix-widget', '--json'], 2, '--json needs a turn number'],
        ['a transcript it cannot read', ['fix-widget', '3'], 2, 'cannot read transcript 3 of fix-widget'],
    ] as const)('refuses %s', async ([, args, status, message], context) => {
        const repository = await withTranscripts(context)
        const result = command(repository, args)

        expect(result.status).toBe(status)
        expect(result.stderr).toContain(message)
        expect(result.stdout).toBe('')
    })

    it('exits 2 outside a Git repository', (context) => {
        expect(command(temporaryDirectory(context), ['fix-widget']).status).toBe(2)
    })
})
