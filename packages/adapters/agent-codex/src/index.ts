import { Agent, AgentError } from '@loopfab/contracts'
import { WORK } from '@loopfab/sandbox'
import type { Command, Vm } from '@loopfab/sandbox'
import { Effect, Layer, Option, Ref, Stream } from 'effect'

import { readOutcome } from './outcome.ts'
import { saveSession, sessionThread, writeSession } from './session.ts'

export interface CodexOptions {
    readonly baseUrl: string
    readonly model: string
    readonly secretEnv: string
    readonly timeoutMs?: number
    readonly instructions?: string
}

export const SKILLS_DIRECTORY = '/etc/codex/skills'

const DEFAULT_TIMEOUT_MS = 300_000

// JSON leaves U+007F raw, TOML refuses it, and Codex would then take the quoted text as a literal string.
const tomlString = (text: string) => JSON.stringify(text).replaceAll('\u{7F}', String.raw`\u007F`)

const invocation = (options: CodexOptions): ((thread: string | undefined) => Command) | undefined => {
    const url = URL.parse(options.baseUrl)

    if (url?.protocol !== 'https:' || url.username || url.password) {
        return undefined
    }

    const flags = [
        '--json',
        '--ignore-user-config',
        '--ignore-rules',
        '--dangerously-bypass-approvals-and-sandbox',
        '-c',
        'model_provider="loopfab"',
        '-c',
        `model=${JSON.stringify(options.model)}`,
        '-c',
        'model_providers.loopfab.name="Loopfab"',
        '-c',
        `model_providers.loopfab.base_url=${JSON.stringify(url.href)}`,
        '-c',
        `model_providers.loopfab.env_key=${JSON.stringify(options.secretEnv)}`,
        '-c',
        'model_providers.loopfab.wire_api="responses"',
        '-c',
        'model_providers.loopfab.request_max_retries=0',
        '-c',
        'model_providers.loopfab.stream_max_retries=0',
        '-c',
        'projects."/work".trust_level="untrusted"',
        ...(options.instructions === undefined
            ? []
            : ['-c', `developer_instructions=${tomlString(options.instructions)}`]),
    ]

    return (thread) => ({
        cmd: 'codex',
        cwd: WORK,
        args: thread === undefined ? ['exec', ...flags, '-'] : ['exec', 'resume', ...flags, thread, '-'],
    })
}

export const makeCodexAgent = (vm: Vm, options: CodexOptions): Layer.Layer<Agent> => {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const command = invocation(options)

    return Layer.effect(
        Agent,
        Effect.gen(function* () {
            const session = yield* Ref.make(Option.none<string>())

            return {
                save: Ref.get(session).pipe(
                    Effect.flatMap(
                        Option.match({
                            onNone: () => Effect.succeedNone,
                            onSome: (thread) => saveSession(vm, thread),
                        }),
                    ),
                ),
                restore: (saved) =>
                    Effect.gen(function* () {
                        if (Option.isSome(yield* Ref.get(session))) {
                            return yield* new AgentError({ reason: 'configuration' })
                        }

                        const [thread, path, data] = yield* sessionThread(saved)
                        yield* writeSession(vm, path, data)
                        yield* Ref.set(session, Option.some(thread))
                    }),
                run: (prompt, transcript) => {
                    if (command === undefined || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
                        return Effect.fail(new AgentError({ reason: 'configuration' }))
                    }

                    return Effect.suspend(() => {
                        let exitCode: number | undefined
                        const rememberExit = (code: number) =>
                            Effect.sync(() => {
                                exitCode = code
                            })
                        const run = Effect.scoped(
                            Effect.gen(function* () {
                                const thread = Option.getOrUndefined(yield* Ref.get(session))
                                const process = yield* vm.execStreamWithStdin(command(thread))

                                if (transcript !== undefined && process.awaitExit !== undefined) {
                                    yield* process.awaitExit.pipe(
                                        Effect.flatMap(rememberExit),
                                        Effect.ignore,
                                        Effect.forkChild({ startImmediately: true }),
                                    )
                                }

                                const [, report] = yield* Effect.zip(
                                    process.write(prompt).pipe(Effect.andThen(process.closeStdin)),
                                    readOutcome(
                                        process.events.pipe(
                                            Stream.tap((event) =>
                                                event._tag === 'Exit' ? rememberExit(event.code) : Effect.void,
                                            ),
                                        ),
                                        thread,
                                        (started) => Ref.set(session, Option.some(started)),
                                        transcript,
                                    ),
                                    { concurrent: true },
                                )

                                return report
                            }),
                        ).pipe(
                            Effect.catchTag('RuntimeFailure', () => Effect.fail(new AgentError({ reason: 'runtime' }))),
                        )

                        return run.pipe(
                            Effect.timeoutOrElse({
                                duration: timeoutMs,
                                orElse: () =>
                                    Effect.fail(
                                        new AgentError({
                                            reason: 'timeout',
                                            ...(exitCode !== undefined && { exitCode }),
                                        }),
                                    ),
                            }),
                        )
                    })
                },
            }
        }),
    )
}
