import { resolve } from 'node:path'

import {
    COMMIT_ID,
    StageFailure,
    captureCandidate,
    issueDigest,
    keepCheckpoint,
    openSession,
    publishTree,
    runCheck,
    scratchDirectory,
    seedSource,
    stageFailure,
} from '@loopfab/attempt'
import type { Session } from '@loopfab/attempt'
import { WorkItem } from '@loopfab/contracts'
import { Effect, Option, Schema } from 'effect'

import { isValidFixed, validateCandidate } from './intake.ts'
import { loadRun, makeJournal } from './journal.ts'
import type { RunProgress } from './journal.ts'
import type { BuildInput, BuildOutcome } from './model.ts'
import { repairPrompt, testRepairPrompt } from './repair.ts'

export { issueDigest, StageFailure } from '@loopfab/attempt'
export type { CheckResult } from '@loopfab/attempt'
export { loadRun } from './journal.ts'
export type { RecordedRun } from './journal.ts'
export type { BuildInput, BuildOutcome, FixedDirectory } from './model.ts'

export const runBuild = Effect.fn('build.run')(function* (request: BuildInput) {
    const workItem = yield* Schema.decodeUnknownEffect(WorkItem)(request.workItem, { onExcessProperty: 'error' }).pipe(
        Effect.mapError(() => new StageFailure({ phase: 'input', operation: 'decode-work-item' })),
    )
    const input = { ...request, workItem }

    if (!COMMIT_ID.test(input.base)) {
        return yield* new StageFailure({ phase: 'input', operation: 'resolve-base' })
    }

    if (!Number.isFinite(input.check.timeoutMs) || input.check.timeoutMs <= 0 || input.check.command.trim() === '') {
        return yield* new StageFailure({ phase: 'input', operation: 'validate-check' })
    }

    if (!Number.isSafeInteger(input.maxRepairs) || input.maxRepairs < 0) {
        return yield* new StageFailure({ phase: 'input', operation: 'validate-repairs' })
    }

    if (Option.isSome(input.fixed) && !isValidFixed(input.fixed.value)) {
        return yield* new StageFailure({ phase: 'input', operation: 'validate-fixed' })
    }

    const repository = resolve(input.repository)
    const issue = issueDigest(workItem.body)
    const recorded = yield* loadRun(workItem.id)

    if (Option.isSome(recorded)) {
        const run = recorded.value

        if (run.status === 'finished') {
            return yield* stageFailure('input', 'resume-run', { detail: `run ${workItem.id} has already finished` })
        }

        if (run.base !== input.base) {
            return yield* stageFailure('input', 'resume-run', { detail: `run ${workItem.id} started from ${run.base}` })
        }

        if (run.issue !== issue) {
            return yield* stageFailure('input', 'resume-run', { detail: `the issue of run ${workItem.id} changed` })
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
            testRepairs: 0,
            pending: Option.some(workItem.body),
            checkpoint: Option.none(),
            session: Option.none(),
        }),
        onSome: (run) => ({
            base: run.base,
            issue,
            checks: run.checks,
            testRepairs: run.testRepairs,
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
                    input.fixed,
                )

                if (candidate._tag === 'tests-changed') {
                    const [first = ''] = candidate.paths

                    if (progress.checks.length + progress.testRepairs + 1 > input.maxRepairs) {
                        return { _tag: 'gate-changed', path: first } as const
                    }

                    const kept = yield* keepCheckpoint(repository, session, source, Option.some(capture.bundle.commit))
                    progress = {
                        ...progress,
                        ...kept,
                        testRepairs: progress.testRepairs + 1,
                        pending: Option.some(testRepairPrompt(candidate.paths)),
                    }
                    yield* save('running', progress)

                    return { _tag: 'repair' } as const
                }

                if (candidate._tag !== 'validated') {
                    return candidate
                }

                const check = yield* runCheck(
                    input,
                    {
                        label: 'build-check',
                        image: input.checkImage,
                        command: input.check.command,
                        timeoutMs: input.check.timeoutMs,
                        resources: input.check.resources,
                    },
                    directory,
                    source,
                    candidate.tree,
                )
                progress = { ...progress, checks: [...progress.checks, check] }

                if (check._tag === 'exited' && check.exitCode === 0) {
                    const published = yield* publishTree(
                        input,
                        repository,
                        source,
                        candidate.tree,
                        `loopfab/build/${workItem.id}`,
                        input.revision ? Option.some(input.base) : Option.none(),
                    )

                    return { ...published, check }
                }

                if (progress.checks.length + progress.testRepairs > input.maxRepairs) {
                    return { _tag: 'check-failed', check } as const
                }

                const kept = yield* keepCheckpoint(repository, session, source, Option.some(capture.bundle.commit))
                progress = {
                    ...progress,
                    ...kept,
                    pending: Option.some(repairPrompt(input.check.command, check)),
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
