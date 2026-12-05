import { join } from 'node:path'

import { Agent } from '@loopfab/contracts'
import { Sandbox, SOURCE, cloneWorkspace, commitWorkspace, exportBundle, stopGuestProcesses } from '@loopfab/sandbox'
import { Effect } from 'effect'

import { CANDIDATE_REF } from './git.ts'
import { BuildFailure } from './model.ts'
import type { BuildInput } from './model.ts'

export const captureCandidate = Effect.fnUntraced(function* (input: BuildInput, directory: string, source: string) {
    return yield* Effect.scoped(
        Effect.gen(function* () {
            const sandbox = yield* Sandbox
            const vm = yield* sandbox
                .create({ ...input.agentVm, mounts: [{ host: source, guest: SOURCE }] })
                .pipe(Effect.mapError(() => new BuildFailure({ phase: 'capture', operation: 'create-vm' })))
            yield* cloneWorkspace(vm, input.base).pipe(
                Effect.mapError(() => new BuildFailure({ phase: 'capture', operation: 'clone-workspace' })),
            )

            const turn = yield* Agent.use((agent) => agent.run(input.workItem.body)).pipe(
                Effect.provide(input.bindAgent(vm)),
                Effect.result,
            )

            if (turn._tag === 'Failure') {
                return { _tag: turn.failure._tag } as const
            }

            yield* stopGuestProcesses(vm).pipe(
                Effect.mapError(() => new BuildFailure({ phase: 'capture', operation: 'stop-agent-processes' })),
            )

            const candidate = yield* commitWorkspace(vm, input.base, input.message, input.identity).pipe(
                Effect.mapError(() => new BuildFailure({ phase: 'capture', operation: 'commit-workspace' })),
            )

            if (candidate._tag === 'NoChanges') {
                return { _tag: 'no-changes' } as const
            }

            const bundle = yield* exportBundle(vm, {
                base: input.base,
                commit: candidate.commit,
                ref: CANDIDATE_REF,
                hostPath: join(directory, 'candidate.bundle'),
            }).pipe(Effect.mapError(() => new BuildFailure({ phase: 'capture', operation: 'export-bundle' })))

            return { _tag: 'captured', bundle } as const
        }),
    )
})
