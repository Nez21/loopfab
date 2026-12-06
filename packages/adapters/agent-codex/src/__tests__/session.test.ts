import { describe, expect, it } from '@effect/vitest'
import { Agent, AgentError } from '@loopfab/contracts'
import type { AgentSession } from '@loopfab/contracts'
import type { Command, ExecEvent, ExecResult, InteractiveExec, Vm } from '@loopfab/sandbox'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Effect, Exit, Option, Stream } from 'effect'

import { makeCodexAgent } from '../index.ts'

const thread = '01a2475a-ee62-73c1-ae77-9f3c99bea006'
const rollout = `sessions/2026/12/06/rollout-2026-12-06T07-54-11-${thread}.jsonl`
const home = '/home/agent/.codex'
const encoder = new TextEncoder()
const options = {
    baseUrl: 'https://api.example/v1',
    model: 'fixture-model',
    secretEnv: 'OPENAI_API_KEY',
    timeoutMs: 100,
}
const turn = (id: string): ExecEvent[] => [
    { _tag: 'Stdout', data: encoder.encode(`${JSON.stringify({ type: 'thread.started', thread_id: id })}\n`) },
    {
        _tag: 'Stdout',
        data: encoder.encode(
            '{"type":"turn.completed","usage":{"input_tokens":4,"cached_input_tokens":0,"output_tokens":2,"reasoning_output_tokens":0}}\n',
        ),
    },
    { _tag: 'Exit', code: 0 },
]
const result = (stdout: string, exitCode = 0): ExecResult => ({
    exitCode,
    stdout,
    stderr: '',
    stdoutTruncated: false,
    stderrTruncated: false,
})

interface Guest {
    readonly located?: ExecResult
    readonly file?: readonly Uint8Array[]
    readonly writeExit?: number
}

const setup = Effect.fnUntraced(function* (guest: Guest = {}) {
    const fake = makeSandboxFake()
    const base = yield* fake.service.create({ label: 'codex-test', image: 'fixture:latest', allowUnpinned: true })
    const commands: Command[] = []
    const reads: string[] = []
    const written: (string | Uint8Array)[] = []
    const vm: Vm = {
        ...base,
        exec: (command) =>
            Effect.sync(() => {
                commands.push(command)

                return guest.located ?? result(`${home}\n${rollout}\n`)
            }),
        readFile: (path) => {
            reads.push(path)

            return Stream.fromIterable(guest.file ?? [encoder.encode('{"rollout":1}\n')])
        },
        execStreamWithStdin: (command) =>
            Effect.sync((): InteractiveExec => {
                commands.push(command)
                const isCodex = command.cmd === 'codex'

                return {
                    events: Stream.fromIterable(
                        isCodex ? turn(thread) : [{ _tag: 'Exit', code: guest.writeExit ?? 0 } satisfies ExecEvent],
                    ),
                    write: (data) =>
                        Effect.sync(() => {
                            if (!isCodex) {
                                written.push(data)
                            }
                        }),
                    closeStdin: Effect.void,
                }
            }),
    }
    const agent = yield* Agent.pipe(Effect.provide(makeCodexAgent(vm, options)))

    return { agent, commands, reads, written }
})

const session = (files: Record<string, string>): AgentSession => ({
    files: new Map(Object.entries(files).map(([path, data]) => [path, encoder.encode(data)])),
})

describe('Codex session save', () => {
    it.effect('saves nothing before a turn has started a thread', () =>
        Effect.gen(function* () {
            const { agent, commands } = yield* setup()
            expect(yield* agent.save).toEqual(Option.none())
            expect(commands).toEqual([])
        }),
    )

    it.effect("saves the recorded thread's rollout file", () =>
        Effect.gen(function* () {
            const { agent, commands, reads } = yield* setup()
            yield* agent.run('build')
            const saved = yield* agent.save

            expect(saved).toEqual(Option.some({ files: new Map([[rollout, encoder.encode('{"rollout":1}\n')]]) }))
            expect(commands[1]).toMatchObject({ cmd: 'sh', cwd: '/work' })
            expect(commands[1]?.args?.at(-1)).toBe(thread)
            expect(reads).toEqual([`${home}/${rollout}`])
        }),
    )

    it.effect.each([
        ['no rollout file', result(`${home}\n`)],
        ['two rollout files', result(`${home}\n${rollout}\n${rollout.replace('07-54-11', '07-55-00')}\n`)],
        ['another thread', result(`${home}\n${rollout.replace('3c99bea006', '3c99bea007')}\n`)],
        ['a relative home', result(`.codex\n${rollout}\n`)],
        ['a failed search', result('', 1)],
    ] as const)('fails with protocol for %s', ([, located]) =>
        Effect.gen(function* () {
            const { agent, reads } = yield* setup({ located })
            yield* agent.run('build')
            expect(yield* Effect.exit(agent.save)).toEqual(Exit.fail(new AgentError({ reason: 'protocol' })))
            expect(reads).toEqual([])
        }),
    )

    it.effect('fails with protocol when the rollout file exceeds 64 MiB', () =>
        Effect.gen(function* () {
            const chunk = new Uint8Array(40 * 1024 * 1024)
            const { agent } = yield* setup({ file: [chunk, chunk] })
            yield* agent.run('build')
            expect(yield* Effect.exit(agent.save)).toEqual(Exit.fail(new AgentError({ reason: 'protocol' })))
        }),
    )
})

describe('Codex session restore', () => {
    it.effect('writes the rollout file through stdin and resumes its thread', () =>
        Effect.gen(function* () {
            const { agent, commands, written } = yield* setup()
            yield* agent.restore(session({ [rollout]: 'saved\n' }))
            yield* agent.run('continue')

            expect(commands[0]).toMatchObject({ cmd: 'sh', cwd: '/work' })
            expect(commands[0]?.args?.at(-1)).toBe(rollout)
            expect(commands[0]?.args?.join(' ')).not.toContain('saved')
            expect(written).toEqual([encoder.encode('saved\n')])
            expect(commands[1]?.args?.slice(0, 2)).toEqual(['exec', 'resume'])
            expect(commands[1]?.args?.slice(-2)).toEqual([thread, '-'])
        }),
    )

    it.effect.each([
        ['no files', {}],
        ['two files', { [rollout]: 'a', 'sessions/extra.jsonl': 'b' }],
        ['a path outside sessions', { [`../${rollout}`]: 'a' }],
        ['a path without a date', { [`sessions/rollout-x-${thread}.jsonl`]: 'a' }],
        ['a thread that is not a UUID', { [rollout.replace(thread, 'zz2475a-ee62-73c1-ae77-9f3c99bea006')]: 'a' }],
    ] as const)('rejects %s with protocol without writing', ([, files]) =>
        Effect.gen(function* () {
            const { agent, commands } = yield* setup()
            expect(yield* Effect.exit(agent.restore(session(files)))).toEqual(
                Exit.fail(new AgentError({ reason: 'protocol' })),
            )
            expect(commands).toEqual([])
        }),
    )

    it.effect('rejects restoring into a binding that already has a thread', () =>
        Effect.gen(function* () {
            const used = yield* setup()
            yield* used.agent.run('build')
            expect(yield* Effect.exit(used.agent.restore(session({ [rollout]: 'a' })))).toEqual(
                Exit.fail(new AgentError({ reason: 'configuration' })),
            )

            const restored = yield* setup()
            yield* restored.agent.restore(session({ [rollout]: 'a' }))
            expect(yield* Effect.exit(restored.agent.restore(session({ [rollout]: 'b' })))).toEqual(
                Exit.fail(new AgentError({ reason: 'configuration' })),
            )
            expect(restored.written).toEqual([encoder.encode('a')])
        }),
    )

    it.effect('reports a failed write as runtime and keeps the binding fresh', () =>
        Effect.gen(function* () {
            const { agent, commands } = yield* setup({ writeExit: 1 })
            expect(yield* Effect.exit(agent.restore(session({ [rollout]: 'a' })))).toEqual(
                Exit.fail(new AgentError({ reason: 'runtime', exitCode: 1 })),
            )
            yield* agent.run('start over')
            expect(commands[1]?.args?.slice(0, 2)).toEqual(['exec', '--json'])
        }),
    )
})
