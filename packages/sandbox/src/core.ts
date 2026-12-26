import { Effect, Redacted, Stream } from 'effect'
import type { Scope } from 'effect'

import { CommandTimeout, CreateFailed, RuntimeFailure } from './errors.ts'
import type { InvalidSpec } from './errors.ts'
import { vmName } from './name.ts'
import { preflight } from './preflight.ts'
import type { HostProbe } from './preflight.ts'
import { DEFAULT_MAX_OUTPUT_BYTES } from './sandbox.ts'
import type { Command, ExecEvent, ExecResult, GuestEntry, InteractiveExec, Sandbox, Vm } from './sandbox.ts'
import { resolveSpec } from './spec.ts'
import type { ResolvedSpec, SandboxSpec } from './spec.ts'

export interface SdkPort {
    readonly probe: HostProbe
    readonly create: (config: SdkVmConfig) => Promise<SdkVm>
    readonly remove: (name: string) => Promise<void>
}

export interface SdkVmConfig {
    readonly name: string
    readonly image: string
    readonly mounts: readonly { readonly host: string; readonly guest: string; readonly readonly: boolean }[]
    readonly env: Readonly<Record<string, string>>
    readonly allow: readonly { readonly host: string; readonly port: number }[]
    readonly secret:
        | {
              readonly env: string
              readonly value: string
              readonly host: string
              readonly headers: readonly string[]
          }
        | undefined
    readonly dns: { readonly nameservers: readonly string[]; readonly rebindProtection: boolean } | undefined
    readonly cpus: number | undefined
    readonly memoryMib: number | undefined
}

export interface SdkVm {
    readonly stopWithTimeout: (timeoutMs: number) => Promise<void>
    readonly kill: () => Promise<void>
    readonly execStream: (command: SdkCommand) => Promise<SdkExecHandle>
    readonly listDirectory: (path: string) => Promise<readonly SdkFsEntry[]>
    readonly openFile: (path: string) => Promise<SdkFileReader>
}

export interface SdkFsEntry {
    readonly path: string
    readonly kind: 'file' | 'directory' | 'symlink' | 'other'
    readonly size: number
}

interface SdkFileReader {
    readonly recv: () => Promise<Uint8Array | undefined>
    readonly close: () => Promise<void>
}

export interface SdkCommand {
    readonly cmd: string
    readonly args: readonly string[]
    readonly cwd: string | undefined
    readonly env: Readonly<Record<string, string>>
    readonly hasStdin: boolean
}

export type SdkExecEvent =
    | { readonly kind: 'started' }
    | { readonly kind: 'stdout' | 'stderr'; readonly data: Uint8Array }
    | { readonly kind: 'exited'; readonly code: number }

export interface SdkExecHandle {
    readonly wait?: () => Promise<number>
    readonly recv: () => Promise<SdkExecEvent | undefined>
    readonly write: (data: Uint8Array) => Promise<void>
    readonly closeStdin: () => Promise<void>
    readonly kill: () => Promise<void>
}

export interface CoreOptions {
    readonly stopTimeoutMs: number
    readonly killTimeoutMs: number
}

const DEFAULT_OPTIONS: CoreOptions = { stopTimeoutMs: 10_000, killTimeoutMs: 5000 }

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

const scrubber =
    (spec: ResolvedSpec) =>
    (text: string): string => {
        const secret = spec.secret === undefined ? '' : Redacted.value(spec.secret.value)

        return secret === '' ? text : text.split(secret).join('<redacted>')
    }

const encoder = new TextEncoder()
const decoder = new TextDecoder()

class Capped {
    private readonly chunks: Uint8Array[] = []

    private readonly limit: number

    private size = 0

    truncated = false

    constructor(limit: number) {
        this.limit = limit
    }

    push(data: Uint8Array) {
        const room = this.limit - this.size

        if (data.byteLength > room) {
            this.truncated = true
        }

        if (room <= 0) {
            return
        }

        const kept = data.byteLength > room ? data.subarray(0, room) : data
        this.chunks.push(kept)
        this.size += kept.byteLength
    }

    text() {
        return decoder.decode(Buffer.concat(this.chunks))
    }
}

const toExecEvent = (event: Exclude<SdkExecEvent, { kind: 'started' }>): ExecEvent => {
    switch (event.kind) {
        case 'stdout': {
            return { _tag: 'Stdout', data: event.data }
        }

        case 'stderr': {
            return { _tag: 'Stderr', data: event.data }
        }

        case 'exited': {
            return { _tag: 'Exit', code: event.code }
        }
    }
}

const attempt = (run: () => Promise<unknown>) => Effect.ignore(Effect.tryPromise(run))

const describe = (command: Command) => [command.cmd, ...(command.args ?? [])].join(' ')

const makeVm = (name: string, spec: ResolvedSpec, sdkVm: SdkVm, scrub: (text: string) => string): Vm => {
    const failure = (error: unknown) => new RuntimeFailure({ vm: name, message: scrub(message(error)) })

    const open = (command: Command, hasStdin: boolean) =>
        Effect.acquireRelease(
            Effect.callback<{ handle: SdkExecHandle; exited: boolean }, RuntimeFailure>((resume, signal) => {
                void sdkVm
                    .execStream({
                        cmd: command.cmd,
                        args: command.args ?? [],
                        cwd: command.cwd,
                        env: command.env ?? {},
                        hasStdin,
                    })
                    .then(async (handle) => {
                        if (signal.aborted) {
                            await handle.kill().catch(() => {})
                        } else {
                            resume(Effect.succeed({ handle, exited: false }))
                        }
                    })
                    .catch((error: unknown) => {
                        resume(Effect.fail(failure(error)))
                    })
            }),
            (opened) =>
                opened.exited
                    ? Effect.void
                    : attempt(() => opened.handle.kill()).pipe(
                          Effect.timeoutOrElse({ duration: '5 seconds', orElse: () => Effect.void }),
                      ),
            { interruptible: true },
        )

    const events = (opened: { handle: SdkExecHandle; exited: boolean }): Stream.Stream<ExecEvent, RuntimeFailure> =>
        Stream.fromAsyncIterable(
            (async function* () {
                for (;;) {
                    const event = await opened.handle.recv()

                    if (event === undefined) {
                        return
                    }

                    if (event.kind === 'started') {
                        continue
                    }

                    const mapped = toExecEvent(event)

                    if (mapped._tag === 'Exit') {
                        opened.exited = true
                    }

                    yield mapped

                    if (mapped._tag === 'Exit') {
                        return
                    }
                }
            })(),
            failure,
        )

    const execStream = (command: Command) => Stream.unwrap(Effect.map(open(command, false), events))

    const execStreamWithStdin = (command: Command): Effect.Effect<InteractiveExec, RuntimeFailure, Scope.Scope> =>
        Effect.map(open(command, true), (opened) => ({
            events: events(opened),
            ...(opened.handle.wait !== undefined && {
                awaitExit: Effect.tryPromise({ try: opened.handle.wait, catch: failure }).pipe(
                    Effect.tap(() =>
                        Effect.sync(() => {
                            opened.exited = true
                        }),
                    ),
                ),
            }),
            write: (data: Uint8Array | string) =>
                Effect.tryPromise({
                    try: () => opened.handle.write(typeof data === 'string' ? encoder.encode(data) : data),
                    catch: failure,
                }),
            closeStdin: Effect.tryPromise({ try: () => opened.handle.closeStdin(), catch: failure }),
        }))

    const exec = (command: Command): Effect.Effect<ExecResult, CommandTimeout | RuntimeFailure> => {
        const limit = command.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES
        const stdout = new Capped(limit)
        const stderr = new Capped(limit)
        let exitCode: number | undefined

        const run = Stream.runForEach(execStream(command), (event) =>
            Effect.sync(() => {
                switch (event._tag) {
                    case 'Stdout': {
                        stdout.push(event.data)
                        break
                    }

                    case 'Stderr': {
                        stderr.push(event.data)
                        break
                    }

                    case 'Exit': {
                        exitCode = event.code
                        break
                    }
                }
            }),
        )

        const timed =
            command.timeoutMs === undefined
                ? run
                : Effect.timeoutOrElse(run, {
                      duration: command.timeoutMs,
                      orElse: () =>
                          Effect.fail(
                              new CommandTimeout({
                                  vm: name,
                                  command: describe(command),
                                  timeoutMs: command.timeoutMs ?? 0,
                                  stdout: stdout.text(),
                                  stderr: stderr.text(),
                              }),
                          ),
                  })

        return Effect.flatMap(timed, () =>
            exitCode === undefined
                ? Effect.fail(failure(`"${describe(command)}" ended without an exit status`))
                : Effect.succeed({
                      exitCode,
                      stdout: stdout.text(),
                      stderr: stderr.text(),
                      stdoutTruncated: stdout.truncated,
                      stderrTruncated: stderr.truncated,
                  }),
        )
    }

    const listDirectory = (path: string): Effect.Effect<readonly GuestEntry[], RuntimeFailure> =>
        Effect.tryPromise({ try: () => sdkVm.listDirectory(path), catch: failure }).pipe(
            Effect.map((entries) =>
                entries.map((entry) => ({
                    name: entry.path.split('/').findLast((segment) => segment !== '') ?? '',
                    kind: entry.kind,
                    size: entry.size,
                })),
            ),
        )

    const readFile = (path: string): Stream.Stream<Uint8Array, RuntimeFailure> =>
        Stream.unwrap(
            Effect.acquireRelease(Effect.tryPromise({ try: () => sdkVm.openFile(path), catch: failure }), (reader) =>
                attempt(() => reader.close()),
            ).pipe(
                Effect.map((reader) =>
                    Stream.fromAsyncIterable(
                        (async function* () {
                            for (;;) {
                                const chunk = await reader.recv()

                                if (chunk === undefined) {
                                    return
                                }

                                yield chunk
                            }
                        })(),
                        failure,
                    ),
                ),
            ),
        )

    return {
        name,
        mounts: spec.mounts.map((mount) => ({ host: mount.host, guest: mount.guest, writable: mount.writable })),
        exec,
        execStream,
        execStreamWithStdin,
        listDirectory,
        readFile,
    }
}

const toSdkConfig = (name: string, spec: ResolvedSpec): SdkVmConfig => ({
    name,
    image: spec.image,
    mounts: spec.mounts.map((mount) => ({ host: mount.host, guest: mount.guest, readonly: !mount.writable })),
    env: spec.env,
    allow: spec.allow,
    secret:
        spec.secret === undefined
            ? undefined
            : {
                  env: spec.secret.env,
                  value: Redacted.value(spec.secret.value),
                  host: spec.secret.host,
                  headers: spec.secret.headers,
              },
    dns: spec.dns,
    cpus: spec.cpus,
    memoryMib: spec.memoryMib,
})

const release = (sdk: SdkPort, name: string, sdkVm: SdkVm, options: CoreOptions, scrub: (text: string) => string) => {
    const step = (label: string, timeoutMs: number, run: () => Promise<void>) =>
        Effect.tryPromise({ try: run, catch: (error) => scrub(message(error)) }).pipe(
            Effect.timeoutOrElse({
                duration: timeoutMs,
                orElse: () => Effect.fail(`${label} timed out after ${timeoutMs}ms`),
            }),
            Effect.tapError((reason) => Effect.logWarning(`sandbox ${name}: ${label} failed: ${reason}`)),
        )

    return step('stop', options.stopTimeoutMs + 1000, () => sdkVm.stopWithTimeout(options.stopTimeoutMs)).pipe(
        Effect.catch(() => step('kill', options.killTimeoutMs, () => sdkVm.kill())),
        Effect.ignore,
        Effect.andThen(step('remove', options.killTimeoutMs, () => sdk.remove(name)).pipe(Effect.ignore)),
    )
}

export const makeSandbox = (sdk: SdkPort, overrides: Partial<CoreOptions> = {}): Sandbox['Service'] => {
    const options = { ...DEFAULT_OPTIONS, ...overrides }

    const create = (input: SandboxSpec): Effect.Effect<Vm, InvalidSpec | CreateFailed, Scope.Scope> =>
        Effect.gen(function* () {
            const spec = yield* resolveSpec(input)
            const name = vmName(spec.label)
            const scrub = scrubber(spec)

            const sdkVm = yield* Effect.acquireRelease(
                Effect.tryPromise({
                    try: () => sdk.create(toSdkConfig(name, spec)),
                    catch: (error) => new CreateFailed({ vm: name, message: scrub(message(error)) }),
                }).pipe(Effect.tapError(() => attempt(() => sdk.remove(name)))),
                (vm) => release(sdk, name, vm, options, scrub),
            )

            return makeVm(name, spec, sdkVm, scrub)
        })

    return { preflight: preflight(sdk.probe), create }
}
