import { resolve } from 'node:path'

import { WorkItem } from '@loopfab/contracts'
import { Effect, Schema } from 'effect'

import { captureCandidate, openSession } from './capture.ts'
import type { Session } from './capture.ts'
import { checkCandidate, publishCandidate } from './check.ts'
import { COMMIT_ID, scratchDirectory, seedSource } from './git.ts'
import { validateCandidate } from './intake.ts'
import { BuildFailure } from './model.ts'
import type { BuildInput, BuildOutcome, CheckResult } from './model.ts'
import { repairPrompt } from './repair.ts'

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

    if (!Number.isSafeInteger(input.maxRepairs) || input.maxRepairs < 0) {
        return yield* new BuildFailure({ phase: 'input', operation: 'validate-repairs' })
    }

    const repository = resolve(input.repository)
    const checks: CheckResult[] = []
    const ended = <Disposition extends object>(disposition: Disposition) =>
        ({ id: workItem.id, base: input.base, checks: [...checks], ...disposition }) as const

    const attempt = (session: Session, prompt: string) =>
        Effect.scoped(
            Effect.gen(function* () {
                const directory = yield* scratchDirectory
                const source = yield* seedSource(directory, repository, input.base)
                const capture = yield* captureCandidate(input, session, prompt, directory)

                if (capture._tag !== 'captured') {
                    return capture
                }

                const candidate = yield* validateCandidate(
                    directory,
                    source,
                    input.base,
                    capture.bundle.hostPath,
                    capture.bundle.commit,
                )

                if (candidate._tag !== 'validated') {
                    return candidate
                }

                const check = yield* checkCandidate(input, directory, source, candidate.tree)
                checks.push(check)

                if (check._tag !== 'exited' || check.exitCode !== 0) {
                    return { _tag: 'check-failed', check } as const
                }

                return yield* publishCandidate(input, repository, source, candidate.tree, check)
            }),
        )

    const run = Effect.gen(function* () {
        const directory = yield* scratchDirectory
        const source = yield* seedSource(directory, repository, input.base)
        const session = yield* openSession(input, source)
        let outcome = yield* attempt(session, workItem.body)

        for (let repairs = 0; outcome._tag === 'check-failed' && repairs < input.maxRepairs; repairs++) {
            outcome = yield* attempt(session, repairPrompt(input.check.command, outcome.check))
        }

        return ended(outcome) satisfies BuildOutcome
    })

    return yield* Effect.scoped(run)
})
