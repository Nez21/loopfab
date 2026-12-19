import { RunState } from '@loopfab/contracts'
import { loadReviewRun } from '@loopfab/review'
import { makeGitRunState } from '@loopfab/state-gitref'
import { loadVerify } from '@loopfab/verify'
import { Effect, Option, Schema } from 'effect'

import { Refused } from './errors.ts'
import { feedbackNamespace } from './feedback.ts'
import { git } from './git.ts'
import { reviewOutcomeOf, reviewStatusLines } from './review.ts'
import { STAGES } from './stage.ts'
import { verifyOutcomeOf, verifyStatusLines } from './verify.ts'
import { WORKFLOW_NAMESPACE, showWorkflowRun } from './workflow-run.ts'

export class UnknownRun extends Schema.TaggedError<UnknownRun>()('UnknownRun', {
    id: Schema.String,
}) {}

class MissingStageRun extends Schema.TaggedError<MissingStageRun>()('MissingStageRun', {
    id: Schema.String,
    stage: Schema.String,
}) {}

export const repositoryOf = (cwd: string) =>
    git(cwd, ['rev-parse', '--show-toplevel']).pipe(
        Effect.flatMap((result) =>
            result.code === 0
                ? Effect.succeed(result.stdout.trim())
                : Effect.fail(new Refused({ reason: 'not inside a Git repository' })),
        ),
    )

export const unreadable = (failure: { readonly operation: string; readonly detail?: string | undefined }) =>
    new Refused({ reason: `cannot read runs: ${failure.detail ?? failure.operation}` })

const stages = Object.values(STAGES)

const REVIEW_STAGE = 'review'
const VERIFY_STAGE = 'verify'

const stageLines = (id: string, stage: string, namespace: string) => {
    switch (stage) {
        case 'spec': {
            return STAGES.spec.show(id, namespace)
        }

        case 'build': {
            return STAGES.build.show(id, namespace)
        }

        case REVIEW_STAGE: {
            return loadReviewRun(id).pipe(Effect.map(Option.map((run) => reviewStatusLines(id, run, namespace))))
        }

        case VERIFY_STAGE: {
            return loadVerify(id).pipe(Effect.map(Option.map((run) => verifyStatusLines(id, run, namespace))))
        }

        default: {
            return Effect.succeed(Option.none<string[]>())
        }
    }
}

const showStage = (repository: string, id: string, stage: string, namespace = stage) =>
    stageLines(id, stage, namespace).pipe(
        Effect.mapError(unreadable),
        Effect.provide(makeGitRunState(repository, namespace)),
    )

const showWorkflow = (repository: string, id: string) =>
    showWorkflowRun(id).pipe(
        Effect.mapError(unreadable),
        Effect.provide(makeGitRunState(repository, WORKFLOW_NAMESPACE)),
    )

const showSelectedStage = Effect.fnUntraced(function* (repository: string, id: string, selected: string) {
    const show = (stage: string) =>
        stage === WORKFLOW_NAMESPACE
            ? showWorkflow(repository, id).pipe(Effect.map(Option.map((workflow) => workflow.lines)))
            : showStage(repository, id, stage)

    const shown = yield* show(selected)

    if (Option.isSome(shown)) {
        return shown.value
    }

    const known = yield* Effect.findFirst(['spec', 'build', REVIEW_STAGE, VERIFY_STAGE, WORKFLOW_NAMESPACE], (stage) =>
        stage === selected ? Effect.succeed(false) : show(stage).pipe(Effect.map(Option.isSome)),
    )

    if (Option.isNone(known)) {
        const feedback = yield* showStage(repository, id, 'build', feedbackNamespace(1))

        if (Option.isNone(feedback)) {
            return yield* new UnknownRun({ id })
        }
    }

    return yield* new MissingStageRun({ id, stage: selected })
})

const showRun = Effect.fnUntraced(function* (repository: string, id: string) {
    const sections: string[][] = []

    for (const stage of stages) {
        const shown = yield* showStage(repository, id, stage.name)

        if (Option.isSome(shown)) {
            sections.push(shown.value)
        }
    }

    for (let round = 1; ; round++) {
        const shown = yield* showStage(repository, id, 'build', feedbackNamespace(round))

        if (Option.isNone(shown)) {
            break
        }

        sections.push([`feedback build ${round}:`, ...shown.value])
    }

    for (const stage of [REVIEW_STAGE, VERIFY_STAGE]) {
        const shown = yield* showStage(repository, id, stage)

        if (Option.isSome(shown)) {
            sections.push(shown.value)
        }
    }

    const workflow = yield* showWorkflow(repository, id)

    if (Option.isSome(workflow)) {
        sections.push(workflow.value.lines)

        for (const step of workflow.value.steps) {
            if (step.namespace === undefined) {
                continue
            }

            const shown = yield* showStage(repository, id, step.stage, step.namespace)

            if (Option.isSome(shown)) {
                sections.push([`step ${step.step} (${step.namespace}):`, ...shown.value])
            }
        }
    }

    if (sections.length === 0) {
        return yield* new UnknownRun({ id })
    }

    return sections.flatMap((lines, index) => (index === 0 ? lines : ['', ...lines]))
})

const listRuns = Effect.fnUntraced(function* (repository: string, selected: Option.Option<string>) {
    const includes = (stage: string) => Option.isNone(selected) || selected.value === stage
    const lines: string[] = []

    for (const stage of stages) {
        if (!includes(stage.name)) {
            continue
        }

        yield* Effect.gen(function* () {
            const state = yield* RunState
            const runs = yield* state.list.pipe(Effect.mapError(unreadable))

            for (const summary of runs) {
                const run = yield* stage.load(summary.id).pipe(Effect.mapError(unreadable))
                const outcome = Option.match(run, {
                    onNone: () => 'unreadable',
                    onSome: (recorded) => Option.getOrElse(recorded.outcome, () => 'in progress'),
                })
                lines.push(`${stage.name}\t${summary.id}\t${summary.status}\t${outcome}`)
            }
        }).pipe(Effect.provide(makeGitRunState(repository, stage.name)))
    }

    if (includes(REVIEW_STAGE)) {
        yield* Effect.gen(function* () {
            const state = yield* RunState
            const runs = yield* state.list.pipe(Effect.mapError(unreadable))

            for (const summary of runs) {
                const run = yield* loadReviewRun(summary.id).pipe(Effect.mapError(unreadable))
                const outcome = Option.match(run, { onNone: () => 'unreadable', onSome: reviewOutcomeOf })
                lines.push(`${REVIEW_STAGE}\t${summary.id}\t${summary.status}\t${outcome}`)
            }
        }).pipe(Effect.provide(makeGitRunState(repository, REVIEW_STAGE)))
    }

    if (includes(VERIFY_STAGE)) {
        yield* Effect.gen(function* () {
            const state = yield* RunState
            const runs = yield* state.list.pipe(Effect.mapError(unreadable))

            for (const summary of runs) {
                const run = yield* loadVerify(summary.id).pipe(Effect.mapError(unreadable))
                const outcome = Option.match(run, { onNone: () => 'unreadable', onSome: verifyOutcomeOf })
                lines.push(`${VERIFY_STAGE}\t${summary.id}\t${summary.status}\t${outcome}`)
            }
        }).pipe(Effect.provide(makeGitRunState(repository, VERIFY_STAGE)))
    }

    if (includes(WORKFLOW_NAMESPACE)) {
        yield* Effect.gen(function* () {
            const state = yield* RunState
            const runs = yield* state.list.pipe(Effect.mapError(unreadable))

            for (const summary of runs) {
                const run = yield* showWorkflowRun(summary.id).pipe(Effect.mapError(unreadable))
                const outcome = Option.match(run, { onNone: () => 'unreadable', onSome: (shown) => shown.outcome })
                lines.push(`${WORKFLOW_NAMESPACE}\t${summary.id}\t${summary.status}\t${outcome}`)
            }
        }).pipe(Effect.provide(makeGitRunState(repository, WORKFLOW_NAMESPACE)))
    }

    return lines.length === 0
        ? [Option.isSome(selected) ? `no ${selected.value} runs recorded` : 'no runs recorded']
        : lines
})

export const showStatus = Effect.fn('cli.status')(function* (
    cwd: string,
    id: Option.Option<string>,
    stage: Option.Option<string> = Option.none(),
) {
    const repository = yield* repositoryOf(cwd)

    return yield* Option.match(id, {
        onNone: () => listRuns(repository, stage),
        onSome: (value) =>
            Option.isSome(stage) ? showSelectedStage(repository, value, stage.value) : showRun(repository, value),
    })
})
