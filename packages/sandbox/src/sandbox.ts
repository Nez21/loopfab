import { Context } from 'effect'
import type { Effect, Scope, Stream } from 'effect'

import type { CommandTimeout, CreateFailed, HostUnsupported, InvalidSpec, RuntimeFailure } from './errors.ts'
import type { HostInfo } from './preflight.ts'
import type { SandboxSpec } from './spec.ts'

export interface Command {
    readonly cmd: string
    readonly args?: readonly string[]
    readonly cwd?: string
    readonly env?: Readonly<Record<string, string>>
    readonly timeoutMs?: number
    readonly maxOutputBytes?: number
}

export interface ExecResult {
    readonly exitCode: number
    readonly stdout: string
    readonly stderr: string
    readonly stdoutTruncated: boolean
    readonly stderrTruncated: boolean
}

export type ExecEvent =
    | { readonly _tag: 'Stdout'; readonly data: Uint8Array }
    | { readonly _tag: 'Stderr'; readonly data: Uint8Array }
    | { readonly _tag: 'Exit'; readonly code: number }

export interface InteractiveExec {
    readonly awaitExit?: Effect.Effect<number, RuntimeFailure>
    readonly events: Stream.Stream<ExecEvent, RuntimeFailure>
    readonly write: (data: Uint8Array | string) => Effect.Effect<void, RuntimeFailure>
    readonly closeStdin: Effect.Effect<void, RuntimeFailure>
}

export interface VmMount {
    readonly host: string
    readonly guest: string
    readonly writable: boolean
}

export interface GuestEntry {
    readonly name: string
    readonly kind: 'file' | 'directory' | 'symlink' | 'other'
    readonly size: number
}

export interface Vm {
    readonly name: string
    readonly mounts: readonly VmMount[]
    readonly exec: (command: Command) => Effect.Effect<ExecResult, CommandTimeout | RuntimeFailure>
    readonly execStream: (command: Command) => Stream.Stream<ExecEvent, RuntimeFailure>
    readonly execStreamWithStdin: (command: Command) => Effect.Effect<InteractiveExec, RuntimeFailure, Scope.Scope>
    readonly listDirectory: (path: string) => Effect.Effect<readonly GuestEntry[], RuntimeFailure>
    readonly readFile: (path: string) => Stream.Stream<Uint8Array, RuntimeFailure>
}

export class Sandbox extends Context.Service<
    Sandbox,
    {
        readonly preflight: Effect.Effect<HostInfo, HostUnsupported>
        readonly create: (spec: SandboxSpec) => Effect.Effect<Vm, InvalidSpec | CreateFailed, Scope.Scope>
    }
>()('@loopfab/sandbox/Sandbox') {}

export const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024
