import { fromSandbox, stageFailure } from '@loopfab/attempt'
import type { CheckResult, Phase, VmPreparation } from '@loopfab/attempt'
import { applyDelta, deltaMount, prepareDependencies } from '@loopfab/dependencies'
import type { DependencyInput } from '@loopfab/dependencies'
import { Effect } from 'effect'

export type CheckDependencies =
    | { readonly _tag: 'ready'; readonly preparation: VmPreparation }
    | { readonly _tag: 'failed'; readonly command: string; readonly check: CheckResult }

const detailOf = (error: { readonly _tag: string; readonly message?: string }) =>
    error.message === undefined || error.message === '' ? error._tag : `${error._tag}: ${error.message}`

const preparationOf = (phase: Phase, delta: string): VmPreparation => ({
    mounts: [deltaMount(delta)],
    prepare: (vm) =>
        applyDelta(vm, delta).pipe(
            Effect.mapError((failure) =>
                failure._tag === 'ApplyFailed'
                    ? stageFailure(phase, 'apply-dependencies', { exitCode: failure.exitCode, detail: failure.stderr })
                    : fromSandbox(phase, 'apply-dependencies')(failure),
            ),
        ),
})

// The delta for `commit` in `image`. A fetch the candidate can fix becomes a failed check.
export const checkDependencies = (
    input: DependencyInput,
    phase: Phase,
    image: string,
    source: string,
    commit: string,
) =>
    prepareDependencies(input, image, source, commit).pipe(
        Effect.map((prepared): CheckDependencies => {
            if (prepared._tag === 'ready') {
                return { _tag: 'ready', preparation: preparationOf(phase, prepared.delta) }
            }

            const { command, stdout, stderr } = prepared

            return {
                _tag: 'failed',
                command,
                check: prepared.timedOut
                    ? { _tag: 'timed-out', timeoutMs: input.settings.fetch.timeoutMs, stdout, stderr }
                    : {
                          _tag: 'exited',
                          exitCode: prepared.exitCode,
                          stdout,
                          stderr,
                          stdoutTruncated: false,
                          stderrTruncated: false,
                      },
            }
        }),
        Effect.mapError((error) => stageFailure(phase, 'fetch-dependencies', { detail: detailOf(error) })),
    )

// The delta for the agent VM. The base is expected to fetch, so any failure stops the stage.
export const agentDependencies = (input: DependencyInput, image: string, source: string, base: string) =>
    checkDependencies(input, 'capture', image, source, base).pipe(
        Effect.flatMap((prepared) =>
            prepared._tag === 'ready'
                ? Effect.succeed(prepared.preparation)
                : Effect.fail(
                      stageFailure('capture', 'fetch-dependencies', {
                          ...(prepared.check._tag === 'exited' && { exitCode: prepared.check.exitCode }),
                          detail: prepared.check.stderr,
                      }),
                  ),
        ),
    )
