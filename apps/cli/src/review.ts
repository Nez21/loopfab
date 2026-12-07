import { WorkItemId } from '@loopfab/contracts'
import { DEFAULT_MAX_FILE_LINES, planReview } from '@loopfab/review'
import type { FileDecision, ReviewPlan, SelectionSettings } from '@loopfab/review'
import { makeGitRunState } from '@loopfab/state-gitref'
import { Effect, Option, Schema } from 'effect'

import { loadConfig } from './config.ts'
import type { RepositoryConfig } from './config.ts'
import { Refused } from './errors.ts'
import { git } from './git.ts'
import { refuse, repositoryOf } from './preflight.ts'
import { STAGES, branchOf } from './stage.ts'

const isWorkItemId = (id: string) => Schema.is(WorkItemId)(id)

const selectionOf = (config: RepositoryConfig): SelectionSettings => ({
    include: config.review?.include ?? [],
    exclude: config.review?.exclude ?? [],
    maxFileLines: config.review?.maxFileLines ?? DEFAULT_MAX_FILE_LINES,
})

const listOf = (items: readonly string[]) => (items.length === 0 ? 'none' : items.join(', '))

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

const skipReason = (decision: Extract<FileDecision, { _tag: 'skipped' }>, maxFileLines: number) =>
    decision.reason === 'too-large'
        ? `too-large (${plural(decision.file.lines, 'changed line')}, limit ${maxFileLines})`
        : decision.reason

const describeFile = (decision: FileDecision, maxFileLines: number) => {
    const { file } = decision
    const renamed = file.previousPath === undefined ? '' : ` (renamed from ${file.previousPath})`

    return decision._tag === 'reviewed'
        ? `  review ${file.path}${renamed}: ${plural(file.lines, 'changed line')}, rules: ${listOf(decision.rules)}`
        : `  skip   ${file.path}${renamed}: ${skipReason(decision, maxFileLines)}`
}

const planLines = (id: string, plan: ReviewPlan, maxFileLines: number): string[] => {
    const reviewed = plan.files.filter((decision) => decision._tag === 'reviewed').length

    return [
        `review: ${id}`,
        `base: ${plan.base}`,
        `head: ${plan.head}`,
        `rules: ${listOf(plan.rules.map((rule) => rule.id))}`,
        `files: ${reviewed} reviewed, ${plan.files.length - reviewed} skipped`,
        ...plan.files.map((decision) => describeFile(decision, maxFileLines)),
        `groups: ${plan.groups.length}`,
        ...plan.groups.flatMap((group, index) => [
            `  group ${index + 1}: ${plural(group.files.length, 'file')}, ${plural(group.lines, 'changed line')}, rules: ${listOf(group.rules)}`,
            ...group.files.map((path) => `    ${path}`),
        ]),
    ]
}

const unreadable = (failure: { readonly operation: string; readonly detail?: string | undefined }) =>
    new Refused({ reason: `cannot plan the review: ${failure.detail ?? failure.operation}` })

export const previewReview = Effect.fn('cli.review-preview')(function* (cwd: string, id: string) {
    if (!isWorkItemId(id)) {
        return yield* refuse(`${id} is not a valid work item id`)
    }

    const repository = yield* repositoryOf(cwd)
    const recorded = yield* STAGES.build
        .load(id)
        .pipe(Effect.mapError(unreadable), Effect.provide(makeGitRunState(repository, 'build')))

    if (Option.isNone(recorded)) {
        return yield* refuse(`no build run recorded for ${id}`)
    }

    const branch = branchOf('build', id)
    const head = yield* git(repository, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + branch + '^{commit}'])

    if (head.code !== 0) {
        return yield* refuse(`${id} has no published build: ${branch} does not exist`)
    }

    const config = yield* loadConfig(repository, recorded.value.base)
    const selection = selectionOf(config)
    const plan = yield* planReview({
        repository,
        base: recorded.value.base,
        head: head.stdout.trim(),
        selection,
    }).pipe(
        Effect.catchTags({
            ReviewRefused: (refused) => refuse(refused.reason),
            StageFailure: (failure) => Effect.fail(unreadable(failure)),
        }),
    )

    return planLines(id, plan, selection.maxFileLines)
})
