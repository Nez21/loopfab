import { PassThrough } from 'node:stream'

import { expect, it } from '@effect/vitest'
import { reportEvent, withEventSource } from '@loopfab/contracts'
import { ConfigProvider, Effect } from 'effect'

import { output, runWithOutput, streamOutput } from '../output.ts'

const secret = 's[ec]ret.$&'
const configured = ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENAI_API_KEY: secret }))

it.effect.each([false, true])('labels events and protects managed secrets (json: %s)', (json) => {
    const bytes = { stdout: '', stderr: '' }

    return Effect.gen(function* () {
        yield* runWithOutput(
            json,
            'build',
            (channel, text) =>
                Effect.sync(() => {
                    bytes[channel] += text
                }),
            () =>
                Effect.gen(function* () {
                    yield* Effect.forEach(
                        ['vm-1', 'vm-2'],
                        (vm) =>
                            withEventSource(
                                reportEvent({
                                    type: 'agent.message',
                                    data: { itemId: 'same-item', text: `first ${secret}\nsecond\u{1B}[2J` },
                                }),
                                { workItem: 'widget', stage: 'build', step: 'compile', vm, turn: 'turn-1' },
                            ),
                        { concurrency: 'unbounded' },
                    )
                    yield* output.log(`summary ${secret}`)
                    yield* output.error(`diagnostic ${secret}`)

                    return { workItem: 'widget', outcome: 'published', exitCode: 0 }
                }),
        )

        expect(bytes.stdout + bytes.stderr).not.toContain(secret)

        if (json) {
            const events = bytes.stdout
                .trimEnd()
                .split('\n')
                .map((line) => JSON.parse(line))
            expect(events.map(({ sequence }) => sequence)).toEqual([1, 2, 3])
            expect(events.slice(0, 2)).toEqual(
                expect.arrayContaining(
                    ['vm-1', 'vm-2'].map((vm) =>
                        expect.objectContaining({
                            version: 1,
                            timestamp: expect.stringMatching(/Z$/),
                            type: 'agent.message',
                            workItem: 'widget',
                            stage: 'build',
                            step: 'compile',
                            vm,
                            turn: 'turn-1',
                            data: { itemId: 'same-item', text: 'first [redacted]\nsecond\u{1B}[2J' },
                        }),
                    ),
                ),
            )
            expect(events[2]).toMatchObject({ type: 'command.ended', data: { outcome: 'published', exitCode: 0 } })
            expect(bytes.stderr).toBe('summary [redacted]\ndiagnostic [redacted]\n')
        } else {
            expect(bytes.stdout).toContain(
                '[widget / build / compile / vm-1 / turn-1] agent.message first [redacted]\n',
            )
            expect(bytes.stdout).toContain(
                '[widget / build / compile / vm-2 / turn-1] agent.message second\\u{1b}[2J\n',
            )
            expect(bytes.stdout).toContain('summary [redacted]\n')
            expect(bytes.stderr).toBe('diagnostic [redacted]\n')
        }
    }).pipe(Effect.provide(configured))
})

it.effect('stops reporting on a closed stream and unwinds the running operation', () =>
    Effect.gen(function* () {
        const stdout = new PassThrough()
        const stderr = new PassThrough()
        stdout.resume()
        stderr.resume()
        let isReleased = false
        let hasCompleted = false
        const run = runWithOutput(true, 'build', streamOutput(stdout, stderr), () =>
            Effect.gen(function* () {
                yield* reportEvent({ type: 'stage.started', data: {} })
                stdout.destroy()
                yield* reportEvent({ type: 'turn.started', data: {} })
                hasCompleted = true

                return { outcome: 'published', exitCode: 0 }
            }).pipe(
                Effect.ensuring(
                    Effect.sync(() => {
                        isReleased = true
                    }),
                ),
            ),
        )
        expect(yield* Effect.flip(run)).toMatchObject({ _tag: 'RunEnded', code: 1 })
        expect(isReleased).toBe(true)
        expect(hasCompleted).toBe(false)
    }).pipe(Effect.provide(configured)),
)
