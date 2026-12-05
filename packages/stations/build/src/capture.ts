import { join } from 'node:path'

import { Agent } from '@loopfab/contracts'
import { Sandbox, SOURCE, cloneWorkspace, commitWorkspace, exportBundle, stopGuestProcesses } from '@loopfab/sandbox'
import { Effect } from 'effect'

import { fromSandbox } from './failure.ts'
import { CANDIDATE_REF } from './git.ts'
import type { BuildInput } from './model.ts'

export const captureCandidate = Effect.fnUntraced(function* (input: BuildInput, directory: string, source: string) {
    return yield* Effect.scoped(
        Effect.gen(function* () {
            const sandbox = yield* Sandbox
            const vm = yield* sandbox
                .create({ ...input.agentVm, mounts: [{ host: source, guest: SOURCE }] })
                .pipe(Effect.mapError(fromSandbox('capture', 'create-vm')))
            yield* cloneWorkspace(vm, input.base).pipe(Effect.mapError(fromSandbox('capture', 'clone-workspace')))

            const turn = yield* Agent.use((agent) => agent.run(input.workItem.body)).pipe(
                Effect.provide(input.bindAgent(vm)),
                Effect.result,
            )

            if (turn._tag === 'Failure') {
                const failure = turn.failure

                return failure._tag === 'quota'
                    ? ({ _tag: 'quota' } as const)
                    : ({
                          _tag: 'agent-error',
                          reason: failure.reason,
                          ...(failure.exitCode !== undefined && { exitCode: failure.exitCode }),
                      } as const)
            }

            yield* stopGuestProcesses(vm).pipe(Effect.mapError(fromSandbox('capture', 'stop-agent-processes')))

            const candidate = yield* commitWorkspace(vm, input.base, input.message, input.identity).pipe(
                Effect.mapError(fromSandbox('capture', 'commit-workspace')),
            )

            if (candidate._tag === 'NoChanges') {
                return { _tag: 'no-changes' } as const
            }

            const bundle = yield* exportBundle(vm, {
                base: input.base,
                commit: candidate.commit,
                ref: CANDIDATE_REF,
                hostPath: join(directory, 'candidate.bundle'),
            }).pipe(Effect.mapError(fromSandbox('capture', 'export-bundle')))

            return { _tag: 'captured', bundle } as const
        }),
    )
})
