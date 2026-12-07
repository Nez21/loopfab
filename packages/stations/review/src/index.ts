import { git, runGit } from '@loopfab/attempt'
import { Effect } from 'effect'

import { changedFiles } from './changes.ts'
import { groupFiles } from './grouping.ts'
import { ReviewRefused } from './model.ts'
import type { ReviewPlan, ReviewPlanInput } from './model.ts'
import { loadRules } from './rules.ts'
import { selectFiles } from './selection.ts'

export { BUNDLE_LINE_LIMIT, BUNDLE_MIN_FILES, GROUP_FILE_LIMIT, GROUP_LINE_LIMIT } from './grouping.ts'
export { ReviewRefused, SKIP_REASONS } from './model.ts'
export type {
    ChangedFile,
    FileDecision,
    ReviewGroup,
    ReviewPlan,
    ReviewPlanInput,
    ReviewRule,
    SelectionSettings,
    SkipReason,
} from './model.ts'
export { MAX_RULE_BYTES, MAX_RULES, RULES_DIRECTORY } from './rules.ts'
export { DEFAULT_MAX_FILE_LINES, MAX_REVIEWED_FILES } from './selection.ts'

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

export const planReview = Effect.fn('review.plan')(function* (input: ReviewPlanInput) {
    const { base, head } = yield* freezeScope(input)
    const rules = yield* loadRules(input.repository, base)
    const files = selectFiles(yield* changedFiles(input.repository, base, head), input.selection, rules)

    return { base, head, files, rules, groups: groupFiles(files) } satisfies ReviewPlan
})
