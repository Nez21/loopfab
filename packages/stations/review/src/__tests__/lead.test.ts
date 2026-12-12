import { describe, expect, it } from '@effect/vitest'

import { acceptShards, shardLimits } from '../lead.ts'
import type { FileDecision } from '../model.ts'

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

describe('lead shards', () => {
    it('caps shards by tier and raises the line limit for large changes', () => {
        expect(shardLimits([reviewed('a.ts', 100), skipped], 'led')).toEqual({ shards: 6, lines: 800 })
        expect(shardLimits([reviewed('a.ts', 12_000)], 'large')).toEqual({ shards: 10, lines: 1200 })
        expect(shardLimits([reviewed('a.ts', 6000)], 'led')).toEqual({ shards: 6, lines: 1000 })
    })

    it('accepts shards that cover every reviewed file once with their rules', () => {
        const decisions = [reviewed('a.ts', 10, ['r1']), reviewed('b.ts', 20, ['r2']), skipped]

        expect(acceptShards(decisions, [shard('b.ts', 'a.ts')], 'led')).toEqual([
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

        expect(acceptShards(decisions, shards, 'led')).toBeUndefined()
    })

    it('accepts ten shards in the large tier', () => {
        const names = [...'abcdefghij'].map((name) => `${name}.ts`)

        expect(
            acceptShards(
                names.map((name) => reviewed(name, 1)),
                names.map((name) => shard(name)),
                'large',
            ),
        ).toHaveLength(10)
    })
})
