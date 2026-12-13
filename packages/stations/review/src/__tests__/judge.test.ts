import { describe, expect, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import type { ClusterFinding } from '../aggregation.ts'
import type { ConformanceFinding } from '../conformance.ts'
import type { Finding } from '../finding.ts'
import { acceptJudgement, judgePrompt } from '../judge.ts'

const code = (index: number): Finding => ({
    path: 'src/a.ts',
    code: `const v${index} = ${index}`,
    severity: 'low',
    category: 'bug',
    confidence: 'high',
    message: `problem ${index}`,
    startLine: index + 1,
    endLine: index + 1,
})

const spec = {
    dimension: 'completeness',
    severity: 'high',
    requirement: 'Show the name',
    message: 'missing',
} as ConformanceFinding

const CONTENTS = Array.from({ length: 13 }, (_value, index) => `const v${index} = ${index}`).join('\n')
const contentsOf = (path: string) => Effect.succeed(path === 'src/a.ts' ? Option.some(CONTENTS) : Option.none())

const listed = (count: number): ClusterFinding[] => [
    ...Array.from({ length: count }, (_value, index): ClusterFinding => ({
        id: `c${index + 1}`,
        finding: { _tag: 'code', value: code(index) },
    })),
    { id: 's1', finding: { _tag: 'conformance', value: spec } },
]

const report = (extra: Record<string, unknown> = {}) => ({
    dropped: [],
    clusters: [],
    verdict: 'correct' as const,
    explanation: 'fine',
    ...extra,
})

describe('judge', () => {
    it.effect('renumbers code ids after drops and clusters what is left', () =>
        Effect.gen(function* () {
            const judged = yield* acceptJudgement(
                listed(12),
                report({
                    dropped: [
                        { id: 'c1', path: 'src/a.ts', code: 'const v12 = 12', reason: 'handled' },
                        { id: 's1', path: 'src/a.ts', code: 'const v12 = 12', reason: 'spec' },
                    ],
                    clusters: [
                        { title: 'A', cause: 'a', fix: 'f', findings: ['c1', 'c2', 's1'] },
                        {
                            title: 'B',
                            cause: 'b',
                            fix: 'f',
                            findings: Array.from({ length: 10 }, (_v, index) => `c${index + 3}`),
                        },
                    ],
                }),
                contentsOf,
            )

            expect(judged.judge).toEqual({ status: 'complete', verdict: 'correct', explanation: 'fine', rejected: 1 })
            expect(
                judged.dropped
                    .keys()
                    .map((finding) => finding.message)
                    .toArray(),
            ).toEqual(['problem 0'])
            expect(
                Option.map(judged.aggregation, (aggregation) =>
                    aggregation.clusters.map((cluster) => cluster.findings),
                ),
            ).toEqual(Option.some([['c1', 's1'], Array.from({ length: 10 }, (_v, index) => `c${index + 2}`)]))
        }),
    )

    it.effect('skips clustering when ten findings or fewer remain', () =>
        Effect.gen(function* () {
            const judged = yield* acceptJudgement(
                listed(9),
                report({ dropped: [{ id: 'c1', path: 'src/a.ts', code: 'not there', reason: 'no proof' }] }),
                contentsOf,
            )

            expect(judged.judge.rejected).toBe(1)
            expect(judged.dropped.size).toBe(0)
            expect(judged.aggregation).toEqual(Option.none())
        }),
    )
})

describe('judge prompt', () => {
    it('describes specConflict as a boolean only when the change has a spec', () => {
        expect(judgePrompt()).not.toContain('specConflict')
        expect(judgePrompt('openspec/changes/add-x')).toContain('"specConflict" (optional): true when')
    })
})
