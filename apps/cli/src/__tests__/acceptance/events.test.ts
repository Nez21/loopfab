import { PassThrough } from 'node:stream'
import { WriteStream } from 'node:tty'
import { stripVTControlCharacters } from 'node:util'

import { expect, it } from '@effect/vitest'
import { reportEvent, withEventSource } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
import { ConfigProvider, Effect } from 'effect'
import { vi } from 'vitest'

import { runWithOutput, streamOutput } from '../../output.ts'

type SourcedEvent = readonly [EventSource, RunEvent]

const capture = (events: readonly SourcedEvent[], { json = false, terminal = false, key = '' } = {}) =>
    Effect.gen(function* () {
        const stdout = new PassThrough()

        if (terminal) {
            Object.assign(stdout, {
                isTTY: true,
                getColorDepth: () =>
                    WriteStream.prototype.getColorDepth({ TERM: 'xterm-256color', NO_COLOR: process.env['NO_COLOR'] }),
            })
        }

        const chunks: string[] = []
        stdout.setEncoding('utf8').on('data', (chunk: string) => {
            chunks.push(chunk)
        })

        yield* runWithOutput(json, 'build', streamOutput(stdout, new PassThrough()), () =>
            Effect.forEach(events, ([source, event]) => withEventSource(reportEvent(event), source), {
                discard: true,
            }).pipe(Effect.as({ outcome: 'published', exitCode: 0 })),
        ).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENAI_API_KEY: key }))))

        return chunks.join('').trimEnd().split('\n')
    })

const stageStart = (source: EventSource): SourcedEvent => [source, { type: 'stage.started', data: {} }]
const message = (source: EventSource, text: string): SourcedEvent => [
    source,
    { type: 'agent.message', data: { itemId: text, text } },
]

const build = { stage: 'build', step: 'build' } as const
const turn = { ...build, turn: 'a' }
const heading = stageStart({ ...build, workItem: 'widget' })

const resetColorEnvironment = (context: { onTestFinished: (callback: () => void) => void }) => {
    for (const variable of ['FORCE_COLOR', 'NO_COLOR', 'NODE_DISABLE_COLORS']) {
        // oxlint-disable-next-line unicorn/no-useless-undefined
        vi.stubEnv(variable, undefined)
    }

    context.onTestFinished(() => vi.unstubAllEnvs())
}

it.effect('[sc:6cb9c6be] shows the work item heading once across workflow steps', (context) =>
    Effect.gen(function* () {
        resetColorEnvironment(context)
        const lines = yield* capture([heading, stageStart({ stage: 'verify', step: 'repair', workItem: 'widget' })])

        expect(lines).toContain('widget: [build] stage.started')
        expect(lines).toContain('[verify/repair] stage.started')
        expect(lines.filter((line) => line.startsWith('widget: '))).toHaveLength(1)
    }),
)

it.effect('[sc:854e3bfb] preserves turn numbers across interleaving and restarts them in another step', (context) =>
    Effect.gen(function* () {
        resetColorEnvironment(context)
        const lines = yield* capture([
            message(turn, 'first'),
            message({ ...build, turn: 'b' }, 'second'),
            message(turn, 'third'),
            message({ ...build, step: 'repair', turn: 'c' }, 'fourth'),
        ])

        expect(lines.slice(0, 4).map((line) => /^\[[^\]]+\]/u.exec(line)?.[0])).toEqual([
            '[build t1]',
            '[build t2]',
            '[build t1]',
            '[build/repair t1]',
        ])
    }),
)

it.effect('[sc:226cd5c4] renders source labels when the stage is absent', (context) =>
    Effect.gen(function* () {
        resetColorEnvironment(context)
        const lines = yield* capture([
            stageStart({ step: 'repair', group: 'group-1', reviewer: 'r1' }),
            message({}, 'hello'),
        ])

        expect(lines.slice(0, 2)).toEqual(['[repair group-1 r1] stage.started', '> hello'])
    }),
)

it.effect('[sc:fea87040] renders messages and unwraps shell commands', (context) =>
    Effect.gen(function* () {
        resetColorEnvironment(context)
        const lines = yield* capture([
            heading,
            message(turn, 'ready'),
            [turn, { type: 'agent.command.started', data: { itemId: 'start', command: '/bin/sh -lc "echo ready"' } }],
            [
                turn,
                {
                    type: 'agent.command.ended',
                    data: { itemId: 'end', command: "/bin/bash -lc 'echo done'", exitCode: 0 },
                },
            ],
        ])

        expect(lines.slice(1, 4)).toEqual([
            '[build t1] > ready',
            '[build t1] $ echo ready',
            '[build t1] $ echo done (exit 0)',
        ])
    }),
)

it.effect('[sc:9404ab08] aligns the continuation of a multiline message', (context) =>
    Effect.gen(function* () {
        resetColorEnvironment(context)
        const lines = yield* capture([heading, message(turn, 'ready'), message(turn, 'first\nsecond')])

        expect(lines.slice(2, 4)).toEqual(['[build t1] > first', '           second'])
    }),
)

it.effect('[sc:72454905] limits human command output and preserves all seven lines in JSON', (context) =>
    Effect.gen(function* () {
        resetColorEnvironment(context)
        const output = 'one\ntwo\nthree\nfour\nfive\nsix\nseven'
        const events: SourcedEvent[] = [
            heading,
            [
                turn,
                { type: 'agent.command.ended', data: { itemId: 'check', command: 'make check', exitCode: 1, output } },
            ],
        ]

        const human = yield* capture(events)
        expect(human[1]).toBe('[build t1] $ make check (exit 1)')
        expect(human.filter((line) => line.startsWith(' '))).toEqual([
            '           one',
            '           two',
            '           three',
            '           four',
            '           five',
            '           … 2 more lines',
        ])

        const json = yield* capture(events, { json: true })
        expect(json.map((line): unknown => JSON.parse(line))).toContainEqual(
            expect.objectContaining({ type: 'agent.command.ended', data: expect.objectContaining({ output }) }),
        )
    }),
)

it.effect('[sc:b8848e24] redacts a managed secret and escapes a control character in captured output', (context) =>
    Effect.gen(function* () {
        resetColorEnvironment(context)
        const lines = yield* capture(
            [
                [
                    turn,
                    {
                        type: 'agent.command.ended',
                        data: {
                            itemId: 'check',
                            command: 'make check',
                            output: 'test-key\u{1B}[2J\ntwo\nthree\nfour\nfive\nsix',
                        },
                    },
                ],
            ],
            { key: 'test-key' },
        )

        expect(lines[1]).toContain(String.raw`[redacted]\u{1b}[2J`)
        expect(lines.map((line) => line.trimStart())).toContain('… 1 more lines')
    }),
)

it.effect('[sc:cbc6c9ed] colors prefixes, transcripts and failures on a color-capable terminal', (context) =>
    Effect.gen(function* () {
        resetColorEnvironment(context)
        const outcomes: SourcedEvent[] = ['failed', 'refused', 'quota', 'published'].map((outcome) => [
            build,
            { type: 'stage.ended', data: { outcome, durationMs: 0 } },
        ])
        const lines = yield* capture(
            [
                message(turn, 'ready'),
                [turn, { type: 'agent.command.ended', data: { itemId: 'check', command: 'make check', exitCode: 1 } }],
                ...outcomes,
            ],
            { terminal: true },
        )

        for (const line of lines.slice(0, 2)) {
            expect(line).toContain('\u{1B}[2m[build t1]')
        }

        expect(lines[0]).toContain('\u{1B}[36m> ready')
        expect(lines[1]).toContain('\u{1B}[36m$ make check')
        expect(lines[1]).toContain('\u{1B}[31m(exit 1)')

        for (const [index, outcome] of ['failed', 'refused', 'quota'].entries()) {
            expect(lines[index + 2]).toContain('\u{1B}[2m[build]')
            expect(lines[index + 2]).toContain('\u{1B}[31m' + outcome)
        }

        const published = lines.find((line) => stripVTControlCharacters(line).includes('stage.ended published'))
        expect(published).toBeDefined()
        expect(published).toContain('\u{1B}[2m[build]')
        expect(published).not.toContain('\u{1B}[31m')
    }),
)

it.effect('[sc:5385a047] follows Node color policy for pipes and terminals', (context) =>
    Effect.gen(function* () {
        resetColorEnvironment(context)
        const events = [stageStart(build)]
        const [pipe] = yield* capture(events)
        expect(pipe).not.toContain('\u{1B}')

        vi.stubEnv('NO_COLOR', '1')
        const [terminal] = yield* capture(events, { terminal: true })
        expect(terminal).not.toContain('\u{1B}')

        vi.stubEnv('FORCE_COLOR', '1')
        const [forcedPipe] = yield* capture(events)
        expect(forcedPipe).toContain('\u{1B}[2m[build]')
    }),
)

it.effect('[sc:02a74b06] displays reviewer labels and preserves source identities in JSON', (context) =>
    Effect.gen(function* () {
        resetColorEnvironment(context)
        const review = { stage: 'review', step: 'review' } as const
        const first = { ...review, vm: 'vm-a', turn: 'turn-a', turnLabel: 'review-g1-r1' }
        const second = { ...review, vm: 'vm-b', turn: 'turn-b', turnLabel: 'review-g2-r1' }
        const events = [message(first, 'alpha'), message(second, 'beta')]

        const human = yield* capture(events)
        expect(human).toContain('[review review-g1-r1] > alpha')
        expect(human).toContain('[review review-g2-r1] > beta')

        for (const identity of ['vm-a', 'vm-b', 'turn-a', 'turn-b']) {
            expect(human.join('\n')).not.toContain(identity)
        }

        const json = yield* capture(events, { json: true })
        const records = json.map((line): unknown => JSON.parse(line))
        expect(records).toContainEqual(
            expect.objectContaining({
                type: 'agent.message',
                vm: 'vm-a',
                turn: 'turn-a',
                turnLabel: 'review-g1-r1',
                data: expect.objectContaining({ text: 'alpha' }),
            }),
        )
        expect(records).toContainEqual(
            expect.objectContaining({
                type: 'agent.message',
                vm: 'vm-b',
                turn: 'turn-b',
                turnLabel: 'review-g2-r1',
                data: expect.objectContaining({ text: 'beta' }),
            }),
        )
    }),
)
