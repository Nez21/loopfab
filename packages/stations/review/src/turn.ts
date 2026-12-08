import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { runAgentTurn, fetchArgs, fromNode, fromSandbox, git } from '@loopfab/attempt'
import type { AttemptInput } from '@loopfab/attempt'
import { Agent, withEventSource } from '@loopfab/contracts'
import type { AgentErrorReason } from '@loopfab/contracts'
import { Sandbox, WORK, exportFile, stopGuestProcesses } from '@loopfab/sandbox'
import { Context, Effect, Layer, Option, Schema } from 'effect'

export const INPUT = '/tmp/loopfab-review-input'
const REPORT_LIMIT = 256 * 1024

export type TurnInput = Pick<AttemptInput, 'agentVm' | 'bindAgent'>

export type TurnResult<A> =
    | { readonly _tag: 'reported'; readonly value: A }
    | { readonly _tag: 'missing' }
    | { readonly _tag: 'quota' }
    | { readonly _tag: 'agent-error'; readonly reason: AgentErrorReason }

export const prepareWorkspace = Effect.fnUntraced(function* (repository: string, directory: string, head: string) {
    const workspace = join(directory, 'head')
    yield* git('check', directory, 'init-review-workspace', [
        'init',
        '--quiet',
        '--template=',
        `--object-format=${head.length === 40 ? 'sha1' : 'sha256'}`,
        workspace,
    ])
    yield* git('check', workspace, 'fetch-review-head', fetchArgs(repository, `${head}:refs/heads/head`))
    yield* git('check', workspace, 'checkout-review-head', ['checkout', '--quiet', '--detach', head])

    return workspace
})

export const prepareInput = (directory: string, files: ReadonlyMap<string, string>) =>
    Effect.tryPromise({
        try: async () => {
            const path = await mkdtemp(join(directory, 'review-input-'))

            for (const [name, contents] of files) {
                const target = join(path, name)
                await mkdir(dirname(target), { recursive: true })
                await writeFile(target, contents)
            }

            return path
        },
        catch: fromNode('check', 'prepare-review-input'),
    })

export const agentTurn = <Value extends Schema.Top & { readonly DecodingServices: never }>(
    input: TurnInput,
    turn: {
        readonly label: string
        readonly directory: string
        readonly workspace: string
        readonly inputs: string
        readonly prompt: string
        readonly reportFile: string
        readonly schema: Value
    },
) =>
    Effect.scoped(
        Effect.gen(function* () {
            const sandbox = yield* Sandbox
            const vm = yield* sandbox
                .create({
                    ...input.agentVm,
                    label: turn.label,
                    mounts: [
                        { host: turn.workspace, guest: WORK },
                        { host: turn.inputs, guest: INPUT },
                    ],
                })
                .pipe(Effect.mapError(fromSandbox('check', 'create-review-vm')))
            const agent = Context.get(yield* Layer.build(input.bindAgent(vm)), Agent)
            const ran = yield* withEventSource(runAgentTurn(agent, randomUUID(), turn.prompt), {
                turnLabel: turn.label,
            })

            if (ran._tag === 'Failure') {
                return ran.failure._tag === 'quota'
                    ? ({ _tag: 'quota' } as const satisfies TurnResult<Value['Type']>)
                    : ({ _tag: 'agent-error', reason: ran.failure.reason } as const satisfies TurnResult<Value['Type']>)
            }

            yield* stopGuestProcesses(vm).pipe(Effect.mapError(fromSandbox('check', 'stop-review-processes')))
            const exports = yield* Effect.tryPromise({
                try: () => mkdtemp(join(turn.directory, 'review-output-')),
                catch: fromNode('check', 'prepare-review-export'),
            })
            const hostPath = join(exports, 'report.json')
            const report = yield* exportFile(vm, { guestPath: turn.reportFile, hostPath, maxBytes: REPORT_LIMIT }).pipe(
                Effect.andThen(Effect.tryPromise(() => readFile(hostPath, 'utf8'))),
                Effect.flatMap((text) =>
                    Schema.decodeUnknownEffect(Schema.fromJsonString(turn.schema))(text, {
                        onExcessProperty: 'error',
                    }),
                ),
                Effect.map(Option.some),
                Effect.catch((error) =>
                    error._tag === 'RuntimeFailure' || error._tag === 'InvalidSpec'
                        ? Effect.fail(fromSandbox('check', 'export-review-report')(error))
                        : Effect.succeed(Option.none()),
                ),
            )

            return Option.match(report, {
                onNone: (): TurnResult<Value['Type']> => ({ _tag: 'missing' }),
                onSome: (value): TurnResult<Value['Type']> => ({ _tag: 'reported', value }),
            })
        }),
    )
