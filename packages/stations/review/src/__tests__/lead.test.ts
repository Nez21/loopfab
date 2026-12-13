import { describe, expect, it } from '@effect/vitest'

import { acceptShards, matchingRules, planLenses, shardLimits } from '../lead.ts'
import type { FileDecision, Lens, ReviewRule } from '../model.ts'

const reviewed = (path: string, lines: number, rules: readonly string[] = []): FileDecision => ({
    _tag: 'reviewed',
    file: { path, status: 'modified', mode: '100644', binary: false, lines },
    rules,
})

const skipped: FileDecision = {
    _tag: 'skipped',
    file: { path: 'pnpm-lock.yaml', status: 'modified', mode: '100644', binary: false, lines: 5000 },
    reason: 'lockfile',
}

const shard = (...files: string[]) => ({ files, brief: 'brief' })

const rule = (id: string, tags: readonly Lens[] = []): ReviewRule => ({
    id,
    path: `.loopfab/review/rules/${id}.md`,
    paths: ['**'],
    exclude: [],
    tags,
    text: 'text',
})

const effort = (signals: readonly ('tests' | 'spec' | 'sensitive')[]) => ({
    effort: { tier: 'led' as const, lines: 10, files: 2, areas: 1, signals, forced: false },
})

describe('lead shards', () => {
    it('caps shards by tier and raises the line limit for large changes', () => {
        expect(shardLimits([reviewed('a.ts', 100), skipped], 'led')).toEqual({ shards: 6, lines: 800 })
        expect(shardLimits([reviewed('a.ts', 12_000)], 'large')).toEqual({ shards: 10, lines: 1200 })
        expect(shardLimits([reviewed('a.ts', 6000)], 'led')).toEqual({ shards: 6, lines: 1000 })
    })

    it('accepts shards that cover every reviewed file once with their rules', () => {
        const decisions = [reviewed('a.ts', 10, ['r1']), reviewed('b.ts', 20, ['r2']), skipped]

        expect(acceptShards(decisions, [shard('b.ts', 'a.ts')], 'led', [])).toEqual([
            { files: ['b.ts', 'a.ts'], lines: 30, rules: ['r1', 'r2'], brief: 'brief' },
        ])
    })

    it.each([
        { name: 'no shards', shards: [] },
        { name: 'a skipped file', shards: [shard('a.ts', 'b.ts', 'pnpm-lock.yaml')] },
        { name: 'too many shards for led', shards: [...'abcdefg'].map((name) => shard(`${name}.ts`)) },
        { name: 'a shard of several files over the limit', shards: [shard('a.ts', 'big.ts'), shard('b.ts')] },
    ])('rejects $name', ({ shards }) => {
        const decisions = [reviewed('a.ts', 10), reviewed('b.ts', 10), reviewed('big.ts', 795)]

        expect(acceptShards(decisions, shards, 'led', [])).toBeUndefined()
    })

    it('accepts ten shards in the large tier', () => {
        const names = [...'abcdefghij'].map((name) => `${name}.ts`)

        expect(
            acceptShards(
                names.map((name) => reviewed(name, 1)),
                names.map((name) => shard(name)),
                'large',
                [],
            ),
        ).toHaveLength(10)
    })
})

describe('lead rules and lenses', () => {
    it('keeps only rules that match a reviewed file', () => {
        const plan = {
            files: [reviewed('a.ts', 1, ['r1']), skipped],
            rules: [rule('r1'), rule('r2')],
        }

        expect(matchingRules(plan).map((matched) => matched.id)).toEqual(['r1'])
    })

    it('adds attached matching rules to a shard and ignores the rest', () => {
        const decisions = [reviewed('a.ts', 10, ['r1']), reviewed('b.ts', 10, ['r2'])]

        expect(
            acceptShards(
                decisions,
                [
                    { ...shard('a.ts'), rules: ['r2', 'unknown', 'r1'] },
                    { ...shard('b.ts'), rules: ['r3'] },
                ],
                'led',
                [rule('r1'), rule('r2')],
            )?.map((accepted) => accepted.rules),
        ).toEqual([['r1', 'r2'], ['r2']])
    })

    it.each([
        { name: 'no signal', signals: [], shards: 1, lenses: [] },
        { name: 'changed tests', signals: ['tests'], shards: 1, lenses: ['tests'] },
        { name: 'two shards', signals: [], shards: 2, lenses: ['contracts'] },
        { name: 'sensitive files', signals: ['sensitive'], shards: 1, lenses: ['security'] },
    ] as const)('starts lenses for $name', ({ signals, shards, lenses }) => {
        expect(planLenses(effort(signals), shards, []).map((group) => group.lens)).toEqual(lenses)
    })

    it('starts lenses for tagged rules, gives them their rules and keeps attachments to running lenses', () => {
        const matching = [rule('slow', ['performance']), rule('keys', ['security', 'tests']), rule('plain')]

        expect(
            planLenses(effort([]), 1, matching, [
                { lens: 'performance', rules: ['plain', 'unknown'] },
                { lens: 'contracts', rules: ['plain'] },
            ]),
        ).toEqual([
            { lens: 'tests', rules: ['keys'] },
            { lens: 'security', rules: ['keys'] },
            { lens: 'performance', rules: ['plain', 'slow'] },
        ])
    })
})
