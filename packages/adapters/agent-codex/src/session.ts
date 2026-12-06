import { AgentError } from '@loopfab/contracts'
import type { AgentSession } from '@loopfab/contracts'
import { WORK } from '@loopfab/sandbox'
import type { Vm } from '@loopfab/sandbox'
import { Effect, Option, Schema, Stream } from 'effect'

const MAX_SESSION_BYTES = 64 * 1024 * 1024
const COMMAND_TIMEOUT_MS = 30_000
const ROLLOUT = /^sessions\/\d{4}\/\d{2}\/\d{2}\/rollout-[\w-]+-([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\.jsonl$/
const LOCATE = 'cd "$CODEX_HOME" && pwd && find sessions -type f -name "rollout-*-$1.jsonl"'
const WRITE = 'target="$CODEX_HOME/$1" && mkdir -p "${target%/*}" && cat > "$target"'
const isUuid = Schema.is(Schema.String.check(Schema.isUUID()))

const protocol = () => new AgentError({ reason: 'protocol' })
const runtime = () => new AgentError({ reason: 'runtime' })

const rolloutThread = (path: string): string | undefined => {
    const thread = ROLLOUT.exec(path)?.[1]

    return thread !== undefined && isUuid(thread) ? thread : undefined
}

const readGuestFile = (vm: Vm, path: string) =>
    Effect.gen(function* () {
        const chunks: Uint8Array[] = []
        let size = 0
        yield* Stream.runForEach(vm.readFile(path), (chunk) => {
            size += chunk.length

            if (size > MAX_SESSION_BYTES) {
                return Effect.fail(protocol())
            }

            chunks.push(chunk)

            return Effect.void
        })

        return Buffer.concat(chunks)
    })

export const saveSession = (vm: Vm, thread: string): Effect.Effect<Option.Option<AgentSession>, AgentError> =>
    Effect.gen(function* () {
        const located = yield* vm.exec({
            cmd: 'sh',
            args: ['-c', LOCATE, 'sh', thread],
            cwd: WORK,
            timeoutMs: COMMAND_TIMEOUT_MS,
        })

        if (located.exitCode !== 0) {
            return yield* protocol()
        }

        const [home = '', ...paths] = located.stdout.split('\n').filter((line) => line !== '')
        const [path] = paths

        if (path === undefined || paths.length !== 1 || !home.startsWith('/') || rolloutThread(path) !== thread) {
            return yield* protocol()
        }

        const data = yield* readGuestFile(vm, `${home}/${path}`)

        return Option.some({ files: new Map([[path, new Uint8Array(data)]]) })
    }).pipe(
        Effect.catchTags({
            RuntimeFailure: () => Effect.fail(runtime()),
            CommandTimeout: () => Effect.fail(new AgentError({ reason: 'timeout' })),
        }),
    )

export const sessionThread = (
    session: AgentSession,
): Effect.Effect<readonly [string, string, Uint8Array], AgentError> => {
    const entries = [...session.files]
    const [entry] = entries

    if (entry === undefined || entries.length !== 1) {
        return Effect.fail(protocol())
    }

    const [path, data] = entry
    const thread = rolloutThread(path)

    return thread === undefined || data.length > MAX_SESSION_BYTES
        ? Effect.fail(protocol())
        : Effect.succeed([thread, path, data] as const)
}

export const writeSession = (vm: Vm, path: string, data: Uint8Array): Effect.Effect<void, AgentError> =>
    Effect.scoped(
        Effect.gen(function* () {
            const process = yield* vm.execStreamWithStdin({ cmd: 'sh', args: ['-c', WRITE, 'sh', path], cwd: WORK })
            const [, exitCode] = yield* Effect.zip(
                process.write(data).pipe(Effect.andThen(process.closeStdin)),
                Stream.runFold(
                    process.events,
                    (): number | undefined => undefined,
                    (code, event) => (event._tag === 'Exit' ? event.code : code),
                ),
                { concurrent: true },
            )

            if (exitCode !== 0) {
                return yield* new AgentError({ reason: 'runtime', ...(exitCode !== undefined && { exitCode }) })
            }
        }),
    ).pipe(
        Effect.catchTag('RuntimeFailure', () => Effect.fail(runtime())),
        Effect.timeoutOrElse({
            duration: COMMAND_TIMEOUT_MS,
            orElse: () => Effect.fail(new AgentError({ reason: 'timeout' })),
        }),
    )
