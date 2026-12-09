import { describe, expect, it } from '@effect/vitest'

import { acceptClusters, findingIds, resolveClusters } from '../aggregation.ts'

const cluster = (findings: string[], extra: Record<string, unknown> = {}) => ({
    title: 'title',
    cause: 'cause',
    fix: 'fix',
    findings,
    ...extra,
})

const finding = (path: string, severity: 'critical' | 'high' | 'medium' | 'low') => ({
    path,
    code: 'x',
    severity,
    category: 'bug' as const,
    message: path,
    startLine: 1,
    endLine: 1,
})

describe('acceptClusters', () => {
    it('accepts clusters that hold every finding once', () => {
        expect(
            acceptClusters(['c1', 'c2', 's1'], [cluster(['c1', 's1']), cluster(['c2'], { specConflict: true })]),
        ).toEqual({
            status: 'complete',
            clusters: [
                { title: 'title', cause: 'cause', fix: 'fix', specConflict: false, findings: ['c1', 's1'] },
                { title: 'title', cause: 'cause', fix: 'fix', specConflict: true, findings: ['c2'] },
            ],
        })
    })

    it.each([
        { $name: 'a missing finding', clusters: [cluster(['c1'])] },
        { $name: 'a finding named twice', clusters: [cluster(['c1', 'c2']), cluster(['c2'])] },
        { $name: 'an unknown finding', clusters: [cluster(['c1', 'c2', 'c3'])] },
        { $name: 'an empty cluster', clusters: [cluster(['c1', 'c2']), cluster([])] },
    ])('rejects $$name', ({ clusters }) => {
        expect(acceptClusters(['c1', 'c2'], clusters)).toEqual({ status: 'skipped', reason: 'invalid', clusters: [] })
    })
})

describe('resolveClusters', () => {
    it('takes the highest member severity and sorts clusters by it', () => {
        const listed = findingIds([finding('a.ts', 'low'), finding('b.ts', 'critical'), finding('c.ts', 'medium')], [])
        const resolved = resolveClusters(
            acceptClusters(
                listed.map(({ id }) => id),
                [cluster(['c1'], { title: 'minor' }), cluster(['c3', 'c2'], { title: 'major' })],
            ),
            listed,
        )

        expect(resolved.map(({ title, severity }) => [title, severity])).toEqual([
            ['major', 'critical'],
            ['minor', 'low'],
        ])
        expect(resolved[0]?.findings.map(({ path }) => path)).toEqual(['c.ts', 'b.ts'])
    })

    it('puts the larger cluster first among clusters of one severity', () => {
        const listed = findingIds([finding('a.ts', 'high'), finding('b.ts', 'high'), finding('c.ts', 'high')], [])
        const resolved = resolveClusters(
            acceptClusters(
                listed.map(({ id }) => id),
                [cluster(['c1'], { title: 'alone' }), cluster(['c2', 'c3'], { title: 'shared' })],
            ),
            listed,
        )

        expect(resolved.map(({ title }) => title)).toEqual(['shared', 'alone'])
    })
})
