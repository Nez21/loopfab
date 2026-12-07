import { describe, expect, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { acceptDrops, isProtected } from '../filter.ts'
import type { Finding } from '../finding.ts'

const finding = (extra: Partial<Finding> = {}): Finding => ({
    path: 'src/app.ts',
    code: 'user.name',
    severity: 'high',
    category: 'bug',
    message: 'user may be null',
    startLine: 3,
    endLine: 3,
    ...extra,
})

const FILES: Readonly<Record<string, string>> = {
    'src/app.ts': 'export const show = (user) => {\n    if (user === null) return ""\n    return user.name\n}\n',
}

const contentsOf = (path: string) => Effect.succeed(Option.fromUndefinedOr(FILES[path]))

const drop = (index: number, code = 'if (user === null) return ""', path = 'src/app.ts') => ({
    index,
    path,
    code,
    reason: 'the null case returns early',
})

describe('finding filter', () => {
    it.effect('accepts a drop whose quote exists, ignoring indentation', () =>
        Effect.gen(function* () {
            const filter = yield* acceptDrops([finding()], [drop(0)], contentsOf)

            expect(filter).toEqual({
                status: 'complete',
                dropped: [
                    { index: 0, reason: 'the null case returns early', path: 'src/app.ts', startLine: 2, endLine: 2 },
                ],
                rejected: 0,
            })
        }),
    )

    it.effect.each([
        { $name: 'a quote not in the file', findings: [finding()], proposal: drop(0, 'if (user) return') },
        { $name: 'a file not at the head', findings: [finding()], proposal: drop(0, 'x', 'src/missing.ts') },
        { $name: 'an unknown index', findings: [finding()], proposal: drop(1) },
        { $name: 'a critical finding', findings: [finding({ severity: 'critical' })], proposal: drop(0) },
        { $name: 'a security finding', findings: [finding({ category: 'security' })], proposal: drop(0) },
    ])('rejects $name', ({ findings, proposal }) =>
        Effect.gen(function* () {
            const filter = yield* acceptDrops(findings, [proposal], contentsOf)

            expect(filter).toEqual({ status: 'complete', dropped: [], rejected: 1 })
        }),
    )

    it.effect('rejects a second drop of the same finding', () =>
        Effect.gen(function* () {
            const filter = yield* acceptDrops([finding()], [drop(0), drop(0)], contentsOf)

            expect(filter.dropped).toHaveLength(1)
            expect(filter.rejected).toBe(1)
        }),
    )

    it('protects critical and security findings only', () => {
        expect(
            [
                finding(),
                finding({ severity: 'critical' }),
                finding({ category: 'security', severity: 'low' }),
                finding({ category: 'performance', severity: 'medium' }),
            ].map((item) => isProtected(item)),
        ).toEqual([false, true, true, false])
    })
})
