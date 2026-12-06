import { resolve } from 'node:path'

import { WorkItem } from '@loopfab/contracts'
import { Effect, Option, Schema } from 'effect'

import { captureCandidate, openSession } from './capture.ts'
import type { Session } from './capture.ts'
import { checkCandidate, publishCandidate } from './check.ts'
import { buildFailure } from './failure.ts'
import { COMMIT_ID, fetchArgs, git, scratchDirectory, seedSource } from './git.ts'
import { validateCandidate } from './intake.ts'
import { issueDigest, loadRun, makeJournal } from './journal.ts'
import type { RunProgress } from './journal.ts'
import { BuildFailure } from './model.ts'
import type { BuildInput, BuildOutcome } from './model.ts'
import { repairPrompt } from './repair.ts'

export { issueDigest, loadRun } from './journal.ts'
export type { RecordedRun } from './journal.ts'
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
    const issue = issueDigest(workItem.body)
    const recorded = yield* loadRun(workItem.id)

    if (Option.isSome(recorded)) {
        const run = recorded.value

        if (run.status === 'finished') {
            return yield* buildFailure('input', 'resume-run', { detail: `run ${workItem.id} has already finished` })
        }

        if (run.base !== input.base) {
            return yield* buildFailure('input', 'resume-run', { detail: `run ${workItem.id} started from ${run.base}` })
        }

        if (run.issue !== issue) {
            return yield* buildFailure('input', 'resume-run', { detail: `the issue of run ${workItem.id} changed` })
        }
    }

    const save = makeJournal(
        workItem.id,
        Option.map(recorded, (run) => run.revision),
    )
    let progress: RunProgress = Option.match(recorded, {
        onNone: () => ({
            base: input.base,
            issue,
            checks: [],
            pending: Option.some(workItem.body),
            checkpoint: Option.none(),
            session: Option.none(),
        }),
        onSome: (run) => ({
            base: run.base,
            issue,
            checks: run.checks,
            pending: Option.orElse(run.pending, () => Option.some(workItem.body)),
            checkpoint: run.checkpoint,
            session: run.session,
        }),
    })

    if (Option.isNone(recorded)) {
        yield* save('running', progress)
    }

    const ended = <Disposition extends object>(disposition: Disposition) =>
        ({ id: workItem.id, base: input.base, checks: [...progress.checks], ...disposition }) as const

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
                progress = { ...progress, checks: [...progress.checks, check] }

                if (check._tag === 'exited' && check.exitCode === 0) {
                    return yield* publishCandidate(input, repository, source, candidate.tree, check)
                }

                if (progress.checks.length > input.maxRepairs) {
                    return { _tag: 'check-failed', check } as const
                }

                const commit = capture.bundle.commit
                yield* git('state', repository, 'keep-checkpoint', fetchArgs(source, commit))
                const saved = yield* session.agent.save.pipe(
                    Effect.mapError((error) =>
                        buildFailure('capture', 'save-session', { exitCode: error.exitCode, detail: error.reason }),
                    ),
                )
                progress = {
                    ...progress,
                    pending: Option.some(repairPrompt(input.check.command, check)),
                    checkpoint: Option.some(commit),
                    session: saved,
                }
                yield* save('running', progress)

                return { _tag: 'repair' } as const
            }),
        )

    const run = Effect.gen(function* () {
        const directory = yield* scratchDirectory
        const source = yield* seedSource(directory, repository, input.base, progress.checkpoint)
        const session = yield* openSession(input, source, progress.checkpoint, progress.session)
        let outcome = yield* attempt(
            session,
            Option.getOrElse(progress.pending, () => workItem.body),
        )

        while (outcome._tag === 'repair') {
            outcome = yield* attempt(
                session,
                Option.getOrElse(progress.pending, () => workItem.body),
            )
        }

        const result = ended(outcome) satisfies BuildOutcome

        if (result._tag === 'quota') {
            yield* save('paused', progress, Option.some(result))
        } else {
            progress = { ...progress, pending: Option.none() }
            yield* save('finished', progress, Option.some(result))
        }

        return result
    })

    return yield* Effect.scoped(run)
})
