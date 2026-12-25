import { checkDependencies, stageFailure } from '@loopfab/attempt'
import type { DependencyInput } from '@loopfab/dependencies'
import { Effect } from 'effect'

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
