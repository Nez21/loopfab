import { Effect, Layer, Stream } from 'effect'
import type { Scope } from 'effect'

import { CommandTimeout, CreateFailed, RuntimeFailure } from './errors.ts'
import type { InvalidSpec } from './errors.ts'
import { vmName } from './name.ts'
import { Sandbox } from './sandbox.ts'
import type { Command, ExecEvent, ExecResult, GuestEntry, InteractiveExec, Vm } from './sandbox.ts'
import { validateSpec } from './spec.ts'
import type { ResolvedSpec, SandboxSpec } from './spec.ts'

export interface FakeReply {
    readonly exitCode?: number
    readonly stdout?: string
    readonly stderr?: string
    readonly hang?: boolean
}

export interface FakeScript {
    readonly argv: readonly string[]
    readonly reply: FakeReply | ((command: Command) => FakeReply)
}

export type FakeEvent =
    | { readonly _tag: 'Created'; readonly vm: string; readonly spec: ResolvedSpec }
    | { readonly _tag: 'Exec'; readonly vm: string; readonly command: Command }
    | { readonly _tag: 'Released'; readonly vm: string }

export interface FakeOptions {
    readonly scripts?: readonly FakeScript[]
    readonly failCreate?: string
    readonly files?: Readonly<Record<string, string>>
}

export interface SandboxFake {
    readonly layer: Layer.Layer<Sandbox>
    readonly service: Sandbox['Service']
    readonly events: readonly FakeEvent[]
    readonly commands: (vm?: string) => readonly Command[]
}

const UNSCRIPTED: FakeReply = { exitCode: 127, stderr: 'command not scripted in SandboxFake' }

const encoder = new TextEncoder()

const listFake = (files: Readonly<Record<string, string>>, directory: string): GuestEntry[] => {
    const prefix = directory.endsWith('/') ? directory : `${directory}/`
    const entries = new Map<string, GuestEntry>()

    for (const [path, data] of Object.entries(files)) {
        if (!path.startsWith(prefix)) {
            continue
        }

        const [name = '', ...rest] = path.slice(prefix.length).split('/')

        entries.set(
            name,
            rest.length === 0
                ? { name, kind: 'file', size: encoder.encode(data).byteLength }
                : { name, kind: 'directory', size: 0 },
        )
    }

    return entries.values().toArray()
}

const hasPrefix = (argv: readonly string[], prefix: readonly string[]) =>
    prefix.length <= argv.length && prefix.every((part, index) => argv[index] === part)

export const makeSandboxFake = (options: FakeOptions = {}): SandboxFake => {
    const events: FakeEvent[] = []
    const scripts = (options.scripts ?? []).toSorted((left, right) => right.argv.length - left.argv.length)

    const replyFor = (command: Command): FakeReply => {
        const argv = [command.cmd, ...(command.args ?? [])]
        const script = scripts.find((candidate) => hasPrefix(argv, candidate.argv))

        if (script === undefined) {
            return UNSCRIPTED
        }

        return typeof script.reply === 'function' ? script.reply(command) : script.reply
    }

    const makeVm = (name: string, spec: ResolvedSpec): Vm => {
        const replyEvents = (command: Command): Stream.Stream<ExecEvent> => {
            events.push({ _tag: 'Exec', vm: name, command })
            const reply = replyFor(command)
            const output: ExecEvent[] = []

            if (reply.stdout) {
                output.push({ _tag: 'Stdout', data: encoder.encode(reply.stdout) })
            }

            if (reply.stderr) {
                output.push({ _tag: 'Stderr', data: encoder.encode(reply.stderr) })
            }

            const head = Stream.fromIterable(output)

            return Stream.concat(
                head,
                reply.hang ? Stream.never : Stream.make({ _tag: 'Exit', code: reply.exitCode ?? 0 } as const),
            )
        }

        const exec = (command: Command): Effect.Effect<ExecResult, CommandTimeout> =>
            Effect.suspend(() => {
                const reply = replyFor(command)
                events.push({ _tag: 'Exec', vm: name, command })

                if (reply.hang) {
                    return Effect.fail(
                        new CommandTimeout({
                            vm: name,
                            command: [command.cmd, ...(command.args ?? [])].join(' '),
                            timeoutMs: command.timeoutMs ?? 0,
                            stdout: reply.stdout ?? '',
                            stderr: reply.stderr ?? '',
                        }),
                    )
                }

                return Effect.succeed({
                    exitCode: reply.exitCode ?? 0,
                    stdout: reply.stdout ?? '',
                    stderr: reply.stderr ?? '',
                    stdoutTruncated: false,
                    stderrTruncated: false,
                })
            })

        const execStreamWithStdin = (command: Command): Effect.Effect<InteractiveExec, never, Scope.Scope> =>
            Effect.succeed({
                events: Stream.suspend(() => replyEvents(command)),
                write: () => Effect.void,
                closeStdin: Effect.void,
            })

        return {
            name,
            mounts: spec.mounts,
            listDirectory: (path) => Effect.sync(() => listFake(options.files ?? {}, path)),
            readFile: (path) => {
                const data = options.files?.[path]

                return data === undefined
                    ? Stream.fail(new RuntimeFailure({ vm: name, message: `no such file: ${path}` }))
                    : Stream.make(encoder.encode(data))
            },
            exec,
            execStream: (command) => Stream.suspend(() => replyEvents(command)),
            execStreamWithStdin,
        }
    }

    const create = (input: SandboxSpec): Effect.Effect<Vm, InvalidSpec | CreateFailed, Scope.Scope> =>
        Effect.gen(function* () {
            const spec = yield* validateSpec(input)
            const name = vmName(spec.label)

            if (options.failCreate !== undefined) {
                return yield* new CreateFailed({ vm: name, message: options.failCreate })
            }

            yield* Effect.acquireRelease(
                Effect.sync(() => {
                    events.push({ _tag: 'Created', vm: name, spec })
                }),
                () =>
                    Effect.sync(() => {
                        events.push({ _tag: 'Released', vm: name })
                    }),
            )

            return makeVm(name, spec)
        })

    const service: Sandbox['Service'] = {
        preflight: Effect.succeed({
            platform: 'linux',
            arch: 'x64',
            runtime: { msbPath: '/fake/msb', origin: 'fake' },
        }),
        create,
    }

    return {
        layer: Layer.succeed(Sandbox, service),
        service,
        events,
        commands: (vm) =>
            events.flatMap((event) =>
                event._tag === 'Exec' && (vm === undefined || event.vm === vm) ? [event.command] : [],
            ),
    }
}
