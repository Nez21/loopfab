import { resolve } from 'node:path'

import { WorkItem } from '@loopfab/contracts'
import { Effect, Schema } from 'effect'

import { captureCandidate } from './capture.ts'
import { checkCandidate, publishCandidate } from './check.ts'
import { COMMIT_ID, scratchDirectory, seedSource } from './git.ts'
import { validateCandidate } from './intake.ts'
import { BuildFailure } from './model.ts'
import type { BuildInput, BuildOutcome } from './model.ts'

export { BuildFailure } from './model.ts'
export type { BuildInput, BuildOutcome, CheckResult } from './model.ts'

export const runBuild = Effect.fn('build.run')(function* (request: BuildInput) {
    const workItem = yield* Schema.decodeUnknownEffect(WorkItem)(request.workItem, { onExcessProperty: 'error' }).pipe(
        Effect.mapError(() => new BuildFailure({ phase: 'input', operation: 'decode-work-item' })),
    )
    const input = { ...request, workItem }

    if (!COMMIT_ID.test(input.base)) {
        return yield* new BuildFailure({ phase: 'input', operation: 'resolve-base' })
    }

    if (!Number.isFinite(input.check.timeoutMs) || input.check.timeoutMs <= 0 || input.check.command.trim() === '') {
        return yield* new BuildFailure({ phase: 'input', operation: 'validate-check' })
    }

    const repository = resolve(input.repository)
    const context = { id: workItem.id, base: input.base }

    const attempt = Effect.gen(function* () {
        const directory = yield* scratchDirectory
        const source = yield* seedSource(directory, repository, input.base)
        const capture = yield* captureCandidate(input, directory, source)

        if (capture._tag !== 'captured') {
            return { ...context, ...capture }
        }

        const candidate = yield* validateCandidate(
            directory,
            source,
            input.base,
            capture.bundle.hostPath,
            capture.bundle.commit,
        )

        if (candidate._tag !== 'validated') {
            return { ...context, ...candidate }
        }

        const check = yield* checkCandidate(input, directory, source, candidate.tree)

        if (check._tag !== 'exited' || check.exitCode !== 0) {
            return { ...context, _tag: 'check-failed', check } as const satisfies BuildOutcome
        }

        const published = yield* publishCandidate(input, repository, source, candidate.tree, check)

        return { ...context, ...published }
    })

    return yield* Effect.scoped(attempt)
})
