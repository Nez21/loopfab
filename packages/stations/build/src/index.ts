import { resolve } from 'node:path'

import {
    COMMIT_ID,
    StageFailure,
    captureCandidate,
    checkDependencies,
    fetchArgs,
    fetchCandidate,
    git,
    issueDigest,
    keepCheckpoint,
    makeCommit,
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

import { agentDependencies } from './dependencies.ts'
import { isValidFixed, validateCandidate } from './intake.ts'
import { candidateReference, loadRun, makeJournal } from './journal.ts'
import type { RunProgress } from './journal.ts'
import type { BuildInput, BuildOutcome } from './model.ts'
import { protectedNote, repairPrompt } from './repair.ts'

export { issueDigest, StageFailure } from '@loopfab/attempt'
export type { CheckResult } from '@loopfab/attempt'
export { loadRun } from './journal.ts'
export { DISPUTES } from './intake.ts'
export { isPathMatch } from './paths.ts'
export type { RecordedRun } from './journal.ts'
export type { BuildCandidate, BuildInput, BuildOutcome, FixedDirectory, PathRules } from './model.ts'

const CHECKED_REF = 'refs/heads/loopfab-checked'

const checkedCommit = Effect.fnUntraced(function* (input: BuildInput, source: string, tree: string) {
    const commit = yield* makeCommit('check', input, source, tree, 'Loopfab check snapshot')
    yield* git('check', source, 'keep-checked-commit', ['update-ref', CHECKED_REF, commit])

    return commit
})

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
    const prompt = [workItem.body, ...protectedNote(input.paths.protected)].join('\n\n')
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
            candidates: [],
            pending: Option.some(prompt),
            checkpoint: Option.none(),
            session: Option.none(),
        }),
        onSome: (run) => ({
            base: run.base,
            issue,
            checks: run.checks,
            candidates: run.candidates,
            pending: Option.orElse(run.pending, () => Option.some(prompt)),
            checkpoint: run.checkpoint,
            session: run.session,
        }),
    })

    if (Option.isNone(recorded)) {
        yield* save('running', progress)
    }

    const ended = <Disposition extends object>(disposition: Disposition) =>
        ({
            id: workItem.id,
            base: input.base,
            checks: [...progress.checks],
            candidates: [...progress.candidates],
            ...disposition,
        }) as const

    const attempt = (session: Session, prompt: string) =>
        Effect.scoped(
            Effect.gen(function* () {
                const directory = yield* scratchDirectory
                const source = yield* seedSource(directory, repository, input.base)
                const capture = yield* captureCandidate(input, session, prompt, directory)

                if (capture._tag !== 'captured') {
                    return capture
                }

                const { commit } = capture.bundle

                if (!(yield* fetchCandidate(source, input.base, capture.bundle.hostPath, commit))) {
                    return { _tag: 'invalid-candidate' } as const
                }

                const reference = candidateReference(workItem.id, commit)
                yield* git('state', repository, 'keep-candidate', fetchArgs(source, `+${commit}:${reference}`))
                const kept = {
                    commit,
                    ref: reference,
                    changedTests: [] as readonly string[],
                    dependencyFiles: [] as readonly string[],
                }
                progress = { ...progress, candidates: [...progress.candidates, kept] }
                const candidate = yield* validateCandidate(
                    directory,
                    source,
                    input.base,
                    commit,
                    input.fixed,
                    input.paths,
                )

                if (candidate._tag !== 'validated') {
                    return candidate
                }

                progress = {
                    ...progress,
                    candidates: [
                        ...progress.candidates.slice(0, -1),
                        {
                            ...kept,
                            changedTests: candidate.changedTests,
                            dependencyFiles: candidate.dependencyFiles,
                            ...(candidate.disputes !== undefined && { disputes: candidate.disputes }),
                        },
                    ],
                }

                const dependencies = Option.isSome(input.dependencies)
                    ? yield* checkDependencies(
                          input.dependencies.value,
                          'check',
                          input.checkImage,
                          source,
                          yield* checkedCommit(input, source, candidate.tree),
                      )
                    : undefined
                const failedCommand = dependencies?._tag === 'failed' ? dependencies.command : input.check.command
                const check =
                    dependencies?._tag === 'failed'
                        ? dependencies.check
                        : yield* runCheck(
                              input,
                              {
                                  label: 'build-check',
                                  image: input.checkImage,
                                  command: input.check.command,
                                  timeoutMs: input.check.timeoutMs,
                                  resources: input.check.resources,
                                  ...(dependencies !== undefined && { preparation: dependencies.preparation }),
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
                        input.replaces,
                    )

                    return {
                        ...published,
                        check,
                        dependencyFiles: candidate.dependencyFiles,
                        ...(candidate.disputes !== undefined && { disputes: candidate.disputes }),
                    }
                }

                if (progress.checks.length > input.maxRepairs) {
                    return { _tag: 'check-failed', check } as const
                }

                const checkpoint = yield* keepCheckpoint(repository, session, source, Option.some(commit))
                progress = {
                    ...progress,
                    ...checkpoint,
                    pending: Option.some(repairPrompt(failedCommand, check, input.paths.protected)),
                }
                yield* save('running', progress)

                return { _tag: 'repair' } as const
            }),
        )

    const run = Effect.gen(function* () {
        const directory = yield* scratchDirectory
        const source = yield* seedSource(directory, repository, input.base, progress.checkpoint)
        const agentPreparation = Option.isSome(input.dependencies)
            ? yield* agentDependencies(input.dependencies.value, input.agentVm.image, source, input.base)
            : undefined
        const session = yield* openSession(
            agentPreparation === undefined ? input : { ...input, agentPreparation },
            source,
            progress.checkpoint,
            progress.session,
        )
        let outcome = yield* attempt(
            session,
            Option.getOrElse(progress.pending, () => prompt),
        )

        while (outcome._tag === 'repair') {
            outcome = yield* attempt(
                session,
                Option.getOrElse(progress.pending, () => prompt),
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
