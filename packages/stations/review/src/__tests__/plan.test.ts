import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { planReview } from '../index.ts'
import type { FileDecision, ReviewPlan } from '../index.ts'

import { lines, repositoryFixture } from './fixture.ts'

const decisions = (plan: ReviewPlan) =>
    Object.fromEntries(
        plan.files.map((decision: FileDecision) => [
            decision.file.path,
            decision._tag === 'reviewed' ? 'reviewed' : decision.reason,
        ]),
    )

const refusalOf = (effect: Effect.Effect<ReviewPlan, unknown>) =>
    effect.pipe(
        Effect.flip,
        Effect.map((error) => error as { readonly _tag: string; readonly reason?: string }),
    )

describe('review scope and selection', () => {
    it.live('freezes the commits and decides each changed file once', (context) =>
        Effect.gen(function* () {
            const { base, commit, git, input } = repositoryFixture(context, {
                'src/keep.ts': lines(6),
                'src/gone.ts': 'gone\n',
                'assets/logo.bin': Buffer.from([0, 1, 2]),
            })
            const head = commit({
                'src/keep.ts': undefined,
                'src/moved.ts': lines(7),
                'src/gone.ts': undefined,
                'assets/logo.bin': Buffer.from([0, 1, 3]),
                'src/link.ts': { link: 'moved.ts' },
                'src/new.ts': 'new\n',
                '.env.local': 'TOKEN=x\n',
                'config/server.pem': 'pem\n',
                'pnpm-lock.yaml': 'lock\n',
                'src/generated/api.ts': 'api\n',
                'src/huge.ts': lines(30),
            })
            git('commit', '--quiet', '--allow-empty', '-m', 'later')

            const plan = yield* planReview(input('main~1', { exclude: ['src/generated/**'], maxFileLines: 20 }))

            expect(plan.base).toBe(base)
            expect(plan.head).toBe(head)
            expect(decisions(plan)).toEqual({
                '.env.local': 'secret',
                'assets/logo.bin': 'binary',
                'config/server.pem': 'secret',
                'pnpm-lock.yaml': 'lockfile',
                'src/generated/api.ts': 'excluded',
                'src/gone.ts': 'deleted',
                'src/huge.ts': 'too-large',
                'src/link.ts': 'not-a-file',
                'src/moved.ts': 'reviewed',
                'src/new.ts': 'reviewed',
            })
            expect(plan.files.find((decision) => decision.file.path === 'src/moved.ts')?.file).toMatchObject({
                status: 'renamed',
                previousPath: 'src/keep.ts',
                lines: 1,
            })
        }),
    )

    it.live('lets include admit lockfiles and excluded files but never secrets', (context) =>
        Effect.gen(function* () {
            const { commit, input } = repositoryFixture(context)
            const head = commit({
                'pnpm-lock.yaml': 'lock\n',
                'src/generated/api.ts': 'api\n',
                '.env': 'TOKEN=x\n',
            })

            const plan = yield* planReview(
                input(head, { include: ['pnpm-lock.yaml', 'src/generated/**', '.env'], exclude: ['src/**'] }),
            )

            expect(decisions(plan)).toEqual({
                '.env': 'secret',
                'pnpm-lock.yaml': 'reviewed',
                'src/generated/api.ts': 'reviewed',
            })
        }),
    )

    it.live('reviews at most 200 files in path order', (context) =>
        Effect.gen(function* () {
            const { commit, input } = repositoryFixture(context)
            const head = commit(
                Object.fromEntries(
                    Array.from({ length: 202 }, (_, index) => [`src/f${String(index).padStart(3, '0')}.ts`, 'x\n']),
                ),
            )

            const plan = yield* planReview(input(head))
            const skipped = plan.files.filter((decision) => decision._tag === 'skipped')

            expect(skipped.map((decision) => decision.file.path)).toEqual(['src/f200.ts', 'src/f201.ts'])
            expect(decisions(plan)['src/f200.ts']).toBe('over-limit')
        }),
    )

    it.live('refuses a base that is not an ancestor of the head', (context) =>
        Effect.gen(function* () {
            const { git, commit, input } = repositoryFixture(context)
            git('switch', '--quiet', '--orphan', 'other')
            const other = commit({ 'other.ts': 'other\n' })

            const refusal = yield* refusalOf(planReview(input(other)))

            expect(refusal._tag).toBe('ReviewRefused')
            expect(refusal.reason).toContain('is not an ancestor of')
        }),
    )

    it.live('refuses a revision that is not a commit', (context) =>
        Effect.gen(function* () {
            const { input } = repositoryFixture(context)

            const refusal = yield* refusalOf(planReview(input('missing-branch')))

            expect(refusal).toMatchObject({ _tag: 'ReviewRefused', reason: 'missing-branch is not a commit' })
        }),
    )

    it.live('signals a spec change that spans areas', (context) =>
        Effect.gen(function* () {
            const { commit, input } = repositoryFixture(context)
            const head = commit({
                'src/a.ts': 'a\n',
                'lib/b.ts': 'b\n',
                'openspec/changes/fix-widget/proposal.md': 'why\n',
            })

            const spec = yield* planReview({ ...input(head), specDirectory: 'openspec/changes/fix-widget' })
            const missing = yield* planReview({ ...input(head), specDirectory: 'openspec/changes/other' })

            expect(spec).toMatchObject({ specChange: true, effort: { tier: 'led', signals: ['spec'] } })
            expect(missing).toMatchObject({ specChange: false, effort: { tier: 'solo+', signals: [] } })
        }),
    )
})
