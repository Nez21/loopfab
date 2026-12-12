import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { planReview } from '../index.ts'

import { lines, repositoryFixture } from './fixture.ts'
import type { Files } from './fixture.ts'

describe('review groups', () => {
    it.live.each<{ readonly name: string; readonly files: Files; readonly expected: readonly (readonly string[])[] }>([
        {
            name: 'bundles a small change',
            files: { 'a/x.ts': lines(100), 'b/y.ts': lines(80), 'c/z.ts': lines(20) },
            expected: [['a/x.ts', 'b/y.ts', 'c/z.ts']],
        },
        {
            name: 'splits a large small change by file',
            files: { 'a/x.ts': lines(150), 'b/y.ts': lines(51) },
            expected: [['a/x.ts'], ['b/y.ts']],
        },
        {
            name: 'groups many files by directory',
            files: { 'a/1.ts': 'x\n', 'a/2.ts': 'x\n', 'b/1.ts': 'x\n', 'b/2.ts': 'x\n', 'b/c/1.ts': 'x\n' },
            expected: [['a/1.ts', 'a/2.ts'], ['b/1.ts', 'b/2.ts'], ['b/c/1.ts']],
        },
        {
            name: 'closes a group at ten files',
            files: Object.fromEntries(
                Array.from({ length: 12 }, (_, index) => [`a/${String(index).padStart(2, '0')}.ts`, 'x\n']),
            ),
            expected: [
                Array.from({ length: 10 }, (_, index) => `a/${String(index).padStart(2, '0')}.ts`),
                ['a/10.ts', 'a/11.ts'],
            ],
        },
        {
            name: 'closes a group at 800 lines',
            files: { 'a/1.ts': lines(500), 'a/2.ts': lines(300), 'a/3.ts': lines(1), 'a/4.ts': lines(900) },
            expected: [['a/1.ts', 'a/2.ts'], ['a/3.ts'], ['a/4.ts']],
        },
    ])('$name', ({ files, expected }, context) =>
        Effect.gen(function* () {
            const { commit, input } = repositoryFixture(context)
            const head = commit(files)

            const plan = yield* planReview({ ...input(head), effort: { mode: 'led', sensitive: [] } })

            expect(plan.groups.map((group) => group.files)).toEqual(expected)
        }),
    )

    it.live('keeps every file in one group in the solo+ tier', (context) =>
        Effect.gen(function* () {
            const { commit, input } = repositoryFixture(context)
            const paths = Array.from({ length: 12 }, (_, index) => `a/${String(index).padStart(2, '0')}.ts`)
            const head = commit(Object.fromEntries(paths.map((path) => [path, lines(50)])))

            const plan = yield* planReview(input(head))

            expect(plan.effort.tier).toBe('solo+')
            expect(plan.groups.map((group) => group.files)).toEqual([paths])
        }),
    )

    it.live('counts lines and joins the rules of each group', (context) =>
        Effect.gen(function* () {
            const { commit, input } = repositoryFixture(context, {
                '.loopfab/review/rules/b.md': "---\npaths: ['**/*.ts']\n---\nB\n",
                '.loopfab/review/rules/a.md': "---\npaths: ['**/*.md']\n---\nA\n",
            })
            const head = commit({ 'x.ts': lines(3), 'y.md': lines(2) })

            const plan = yield* planReview(input(head))

            expect(plan.groups).toEqual([{ files: ['x.ts', 'y.md'], lines: 5, rules: ['a', 'b'] }])
        }),
    )

    it.live('plans no groups when nothing is reviewed', (context) =>
        Effect.gen(function* () {
            const { commit, input } = repositoryFixture(context)
            const head = commit({ 'README.md': undefined })

            const plan = yield* planReview(input(head))

            expect(plan.groups).toEqual([])
        }),
    )
})
