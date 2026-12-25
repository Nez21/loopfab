import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { runAgentTurn, fromNode, fromSandbox } from '@loopfab/attempt'
import type { AttemptInput, StageFailure } from '@loopfab/attempt'
import type { AgentError, Quota, SpecDraft, SpecReviewStage } from '@loopfab/contracts'
import { Sandbox, WORK, stopGuestProcesses } from '@loopfab/sandbox'
import { Effect, Schema } from 'effect'

import { bindAgent, clearMessage } from './planning.ts'
import { protocolText, readProtocol } from './protocol.ts'

export const REVIEW_INPUT = '/tmp/loopfab-review-input'
const DISPATCH = 'loopfab-dispatch.json'
const Dispatch = Schema.Struct({
    assignments: Schema.Array(Schema.Struct({ id: protocolText(25), prompt: protocolText(8192) })).check(
        Schema.isMaxLength(10),
    ),
})

type DispatchResult =
    | AgentError
    | Quota
    | { readonly _tag: 'invalid' }
    | { readonly _tag: 'dispatch'; readonly assignments: typeof Dispatch.Type.assignments }

export type ReviewOrchestrator = (stage: SpecReviewStage) => Effect.Effect<DispatchResult, StageFailure>

export const reviewTarget = (directory: string, workspace: string, draft: SpecDraft) =>
    Effect.tryPromise({
        try: async () => {
            if (draft.review === undefined) {
                throw new Error('missing final review plan')
            }

            const { implementationFile, implementationHeading } = draft.review
            const root = join(workspace, draft.directory)
            const files = await readdir(root, { recursive: true, withFileTypes: true })
            const features = []
            let implementation: string | undefined
            let total = 0

            const ordered = files.toSorted((left, right) =>
                join(left.parentPath, left.name).localeCompare(join(right.parentPath, right.name)),
            )

            for (const entry of ordered) {
                if (!entry.isFile()) {
                    continue
                }

                const path = join(entry.parentPath, entry.name)
                const name = path.slice(root.length + 1)

                if (!name.endsWith('.md')) {
                    continue
                }

                const info = await stat(path)
                total += info.size

                if (total > 512 * 1024) {
                    throw new RangeError('review document exceeds 512 KiB')
                }

                const text = await readFile(path, 'utf8')
                const section = `### ${name.replaceAll(/[\r\n]/g, ' ')}\n\n${text.replaceAll(/^(#{1,5})(?=\s)/gm, '$1#')}`

                if (name === implementationFile) {
                    implementation = section
                } else {
                    features.push(section)
                }
            }

            if (implementation === undefined) {
                throw new Error('missing implementation section')
            }

            const target = join(directory, 'review-input')
            await mkdir(target)
            await writeFile(
                join(target, 'target.md'),
                `# Proposed change\n\n${features.join('\n\n')}\n\n## ${implementationHeading}\n\n${implementation}\n`,
            )

            return target
        },
        catch: fromNode('check', 'prepare-review-target'),
    })

export const openOrchestrator = Effect.fnUntraced(function* (
    input: AttemptInput,
    directory: string,
    workspace: string,
    target: string,
    prompt: string,
) {
    const sandbox = yield* Sandbox
    const vm = yield* sandbox
        .create({
            ...input.agentVm,
            label: 'review-orchestrator',
            mounts: [
                { host: workspace, guest: WORK },
                { host: target, guest: REVIEW_INPUT },
                ...(input.agentMounts ?? []),
            ],
        })
        .pipe(Effect.mapError(fromSandbox('check', 'start-review-orchestrator')))
    const agent = yield* bindAgent(input, vm)
    const vmId = randomUUID()

    return Effect.fnUntraced(function* (stage: SpecReviewStage) {
        const ids = stage.assignments.map(({ id }) => id)
        yield* clearMessage(vm, DISPATCH)
        const result = yield* runAgentTurn(
            agent,
            vmId,
            `${prompt}\n\nCurrent stage: ${stage.name}. Request only this stage's assignments, using exactly these IDs in order: ${ids.join(', ')}. Write /tmp/${DISPATCH} as {"assignments":[{"id":"<ID>","prompt":"<complete Goldfish instructions from the skill for this role>"}]} and end the turn. The host supplies the target and mounts only authorized reports at /tmp/loopfab-prior-reports/reports.json. Refer to permitted reports by path instead of quoting findings. The host supplies fixed instructions to the cold reader.`,
        )

        if (result._tag === 'Failure') {
            return result.failure
        }

        yield* stopGuestProcesses(vm).pipe(Effect.mapError(fromSandbox('check', 'stop-orchestrator-processes')))
        const exports = yield* Effect.tryPromise({
            try: () => mkdtemp(join(directory, 'dispatch-')),
            catch: fromNode('check', 'prepare-dispatch-export'),
        })
        const dispatch = yield* readProtocol(vm, exports, DISPATCH, Dispatch)

        if (
            dispatch._tag !== 'message' ||
            dispatch.value.assignments.length !== ids.length ||
            dispatch.value.assignments.some(({ id }, index) => id !== ids[index])
        ) {
            return { _tag: 'invalid' } as const
        }

        return { _tag: 'dispatch', assignments: dispatch.value.assignments } as const
    })
})
