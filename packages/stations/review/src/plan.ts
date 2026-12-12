import { git, runGit } from '@loopfab/attempt'
import { Effect } from 'effect'

import { changedFiles } from './changes.ts'
import { DEFAULT_EFFORT, chooseEffort, isSoloTier } from './effort.ts'
import { groupFiles, groupOf, reviewedFiles } from './grouping.ts'
import { ReviewRefused } from './model.ts'
import type { ReviewPlan, ReviewPlanInput } from './model.ts'
import { loadRules } from './rules.ts'
import { selectFiles } from './selection.ts'

const resolveCommit = Effect.fnUntraced(function* (repository: string, revision: string) {
    const result = yield* runGit('input', repository, 'resolve-revision', [
        'rev-parse',
        '--verify',
        '--quiet',
        '--end-of-options',
        revision + '^{commit}',
    ])

    if (result.code !== 0) {
        return yield* Effect.fail(new ReviewRefused({ reason: `${revision} is not a commit` }))
    }

    return result.output.toString('utf8').trim()
})

const freezeScope = Effect.fnUntraced(function* (input: ReviewPlanInput) {
    const base = yield* resolveCommit(input.repository, input.base)
    const head = yield* resolveCommit(input.repository, input.head)
    const ancestry = yield* runGit('input', input.repository, 'check-ancestry', [
        'merge-base',
        '--is-ancestor',
        base,
        head,
    ])

    if (ancestry.code === 1) {
        return yield* Effect.fail(new ReviewRefused({ reason: `${input.base} is not an ancestor of ${input.head}` }))
    }

    if (ancestry.code !== 0) {
        yield* git('input', input.repository, 'check-ancestry', ['merge-base', '--is-ancestor', base, head])
    }

    return { base, head }
})

const hasDirectory = Effect.fnUntraced(function* (repository: string, head: string, directory: string | undefined) {
    if (directory === undefined) {
        return false
    }

    const listed = yield* git('check', repository, 'find-spec-change', [
        '--literal-pathspecs',
        'ls-tree',
        '-d',
        '--full-tree',
        head,
        '--',
        directory,
    ])

    return listed.toString('utf8').startsWith('040000 tree ')
})

export const planReview = Effect.fn('review.plan')(function* (input: ReviewPlanInput) {
    const { base, head } = yield* freezeScope(input)
    const rules = yield* loadRules(input.repository, base)
    const files = selectFiles(yield* changedFiles(input.repository, base, head), input.selection, rules)
    const hasSpecChange = yield* hasDirectory(input.repository, head, input.specDirectory)
    const effort = chooseEffort(files, input.effort ?? DEFAULT_EFFORT, hasSpecChange)
    const groups = isSoloTier(effort.tier) ? [groupOf(reviewedFiles(files))] : groupFiles(files)

    return { base, head, files, rules, groups, effort, specChange: hasSpecChange } satisfies ReviewPlan
})
