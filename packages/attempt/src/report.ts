import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { Agent, withEventSource } from '@loopfab/contracts'
import type { AgentErrorReason } from '@loopfab/contracts'
import { Sandbox, WORK, exportFile, stopGuestProcesses } from '@loopfab/sandbox'
import { Context, Effect, Layer, Option, Schema } from 'effect'

import { fromNode, fromSandbox } from './failure.ts'
import { fetchArgs, git } from './git.ts'
import type { AttemptInput } from './model.ts'
import { runAgentTurn } from './session.ts'

const REPORT_LIMIT = 256 * 1024

export type ReportTurnInput = Pick<AttemptInput, 'agentVm' | 'agentMounts' | 'bindAgent'>

export type ReportTurnResult<A> =
    | { readonly _tag: 'reported'; readonly value: A }
    | { readonly _tag: 'missing' }
    | { readonly _tag: 'quota' }
    | { readonly _tag: 'agent-error'; readonly reason: AgentErrorReason }

export const prepareHeadWorkspace = Effect.fnUntraced(function* (repository: string, directory: string, head: string) {
    const workspace = join(directory, 'head')
    yield* git('check', directory, 'init-head-workspace', [
        'init',
        '--quiet',
        '--template=',
        `--object-format=${head.length === 40 ? 'sha1' : 'sha256'}`,
        workspace,
    ])
    yield* git('check', workspace, 'fetch-head', fetchArgs(repository, `${head}:refs/heads/head`))
    yield* git('check', workspace, 'checkout-head', ['checkout', '--quiet', '--detach', head])

    return workspace
})

export const prepareTurnInput = (directory: string, files: ReadonlyMap<string, string>) =>
    Effect.tryPromise({
        try: async () => {
            const path = await mkdtemp(join(directory, 'turn-input-'))

            for (const [name, contents] of files) {
                const target = join(path, name)
                await mkdir(dirname(target), { recursive: true })
                await writeFile(target, contents)
            }

            return path
        },
        catch: fromNode('check', 'prepare-turn-input'),
    })

export const reportTurn = <Value extends Schema.Top & { readonly DecodingServices: never }>(
    input: ReportTurnInput,
    turn: {
        readonly label: string
        readonly directory: string
        readonly workspace: string
        readonly inputs: string
        readonly inputGuest: string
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
                        { host: turn.inputs, guest: turn.inputGuest },
                        ...(input.agentMounts ?? []),
                    ],
                })
                .pipe(Effect.mapError(fromSandbox('check', 'create-report-vm')))
            const agent = Context.get(yield* Layer.build(input.bindAgent(vm)), Agent)
            const ran = yield* withEventSource(runAgentTurn(agent, randomUUID(), turn.prompt), {
                turnLabel: turn.label,
            })

            if (ran._tag === 'Failure') {
                return ran.failure._tag === 'quota'
                    ? ({ _tag: 'quota' } as const satisfies ReportTurnResult<Value['Type']>)
                    : ({ _tag: 'agent-error', reason: ran.failure.reason } as const satisfies ReportTurnResult<
                          Value['Type']
                      >)
            }

            yield* stopGuestProcesses(vm).pipe(Effect.mapError(fromSandbox('check', 'stop-report-processes')))
            const exports = yield* Effect.tryPromise({
                try: () => mkdtemp(join(turn.directory, 'report-output-')),
                catch: fromNode('check', 'prepare-report-export'),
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
                        ? Effect.fail(fromSandbox('check', 'export-report')(error))
                        : Effect.succeed(Option.none()),
                ),
            )

            return Option.match(report, {
                onNone: (): ReportTurnResult<Value['Type']> => ({ _tag: 'missing' }),
                onSome: (value): ReportTurnResult<Value['Type']> => ({ _tag: 'reported', value }),
            })
        }),
    )

export interface LineRange {
    readonly start: number
    readonly end: number
}

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/

export const addedRanges = (diff: string): LineRange[] =>
    diff.split('\n').flatMap((line) => {
        const [, start = '', count = '1'] = HUNK.exec(line) ?? []

        if (start === '' || Number(count) === 0) {
            return []
        }

        return { start: Number(start), end: Number(start) + Number(count) - 1 }
    })

const quoteLines = (code: string) => {
    const lines = code.split(/\r?\n/).map((line) => line.trim())
    const first = lines.findIndex((line) => line !== '')
    const last = lines.findLastIndex((line) => line !== '')

    return first === -1 ? [] : lines.slice(first, last + 1)
}

export const isOverlapping = (left: LineRange, right: LineRange) => left.start <= right.end && right.start <= left.end

export const anchorQuote = (contents: string, code: string, changed: readonly LineRange[]): LineRange | undefined => {
    const quote = quoteLines(code)

    if (quote.length === 0) {
        return undefined
    }

    const lines = contents.split(/\r?\n/).map((line) => line.trim())

    for (let index = 0; index + quote.length <= lines.length; index++) {
        const range = { start: index + 1, end: index + quote.length }

        if (
            quote.every((line, offset) => lines[index + offset] === line) &&
            changed.some((added) => isOverlapping(added, range))
        ) {
            return range
        }
    }

    return undefined
}

export const locateQuote = (contents: string, code: string) =>
    anchorQuote(contents, code, [{ start: 1, end: Infinity }])
