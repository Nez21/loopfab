import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

import { it, expect } from '@effect/vitest'
import { RunState } from '@loopfab/contracts'
import { makeGitRunState } from '@loopfab/state-gitref'
import { Effect, Option } from 'effect'

import { repositoryFixture } from '../fixture.ts'

const main = join(import.meta.dirname, '../../main.ts')
const stages = ['spec', 'build', 'review', 'verify', 'workflow'] as const

function status(repository: string, ...args: string[]) {
    return spawnSync('node', [main, 'status', ...args], {
        cwd: repository,
        encoding: 'utf8',
        env: { ...process.env, FORCE_COLOR: '0' },
    })
}

function record(repository: string, stage: string, id: string, progress?: object) {
    return Effect.gen(function* () {
        const state = yield* RunState
        const files = new Map<string, Uint8Array>()

        if (progress !== undefined) {
            files.set(
                stage === 'workflow' ? 'workflow.json' : 'progress.json',
                new TextEncoder().encode(JSON.stringify(progress)),
            )
        }

        yield* state.save(id, { status: 'paused', checkpoint: Option.none(), files }, Option.none())
    }).pipe(Effect.provide(makeGitRunState(repository, stage)))
}

it.effect(
    '[sc:4e497192] filters each stage in unfiltered order',
    (context) =>
        Effect.gen(function* () {
            const { repository, base } = repositoryFixture(context)
            const build = {
                version: 1,
                base,
                issue: 'fixture',
                checks: [],
                pending: Option.getOrNull(Option.none()),
                candidates: [],
                outcome: { _tag: 'quota' },
            }
            const spec = {
                version: 1,
                base,
                issue: 'fixture',
                checks: [],
                problems: [],
                finalReview: false,
                pending: Option.getOrNull(Option.none()),
                reviewing: false,
                outcome: { _tag: 'quota' },
            }
            yield* record(repository, 'spec', 'a', spec)
            yield* record(repository, 'build', 'a', build)
            yield* record(repository, 'build', 'b', build)
            yield* record(repository, 'review', 'a', { version: 1, base, head: base, groups: [] })
            yield* record(repository, 'verify', 'a', {
                version: 1,
                base,
                head: base,
                planDigest: 'd',
                plan: [],
                repairs: 0,
                rounds: [],
            })
            yield* record(repository, 'workflow', 'a', {
                version: 1,
                workflow: 'fix',
                base,
                issue: 'fixture',
                steps: [],
            })
            const all = status(repository)
            expect(all.status).toBe(0)
            const lines = all.stdout.trimEnd().split('\n')

            for (const stage of stages) {
                const result = status(repository, '--stage', stage)
                expect(result.status).toBe(0)
                const selected = result.stdout.trimEnd().split('\n')
                expect(selected).toEqual(lines.filter((line) => line.startsWith(`${stage}\t`)))
                expect(selected).toHaveLength(stage === 'build' ? 2 : 1)

                for (const line of selected) {
                    expect(line.split('\t')).toHaveLength(4)
                    expect(line.split('\t', 1)[0]).toBe(stage)
                }
            }

            expect(
                lines
                    .filter((line) => line.startsWith('build\t'))
                    .map((line) => line.split('\t', 2)[1])
                    .toSorted((left, right) => left.localeCompare(right)),
            ).toEqual(['a', 'b'])
        }),
    30_000,
)

it.effect('[sc:b17e1d60] reports no matching runs', (context) =>
    Effect.gen(function* () {
        const { repository } = repositoryFixture(context)
        yield* record(repository, 'build', 'a')
        const result = status(repository, '--stage', 'review')
        expect(result.status).toBe(0)
        expect(result.stdout).toBe('no review runs recorded\n')
    }),
)

it('[sc:73c9a130] refuses an invalid stage and names the valid stages', (context) => {
    const { repository } = repositoryFixture(context)
    const result = status(repository, '--stage', 'archive')
    expect(result.status).toBe(2)

    for (const stage of stages) {
        expect(result.stderr).toContain(stage)
    }
})

it('[sc:12c05bf3] refuses a stage combined with an ID', (context) => {
    const { repository } = repositoryFixture(context)
    const result = status(repository, 'a', '--stage', 'build')
    expect(result.status).toBe(2)
    expect(result.stderr).toMatch(/--stage.*(?:ID|id)|(?:ID|id).*--stage/)
})

it.effect('[sc:0c93092a] preserves the unfiltered listing', (context) =>
    Effect.gen(function* () {
        const { repository, base } = repositoryFixture(context)
        yield* record(repository, 'build', 'a', {
            version: 1,
            base,
            issue: 'fixture',
            checks: [],
            pending: Option.getOrNull(Option.none()),
            candidates: [],
            outcome: { _tag: 'quota' },
        })
        yield* record(repository, 'spec', 'b', {
            version: 1,
            base,
            issue: 'fixture',
            checks: [],
            problems: [],
            finalReview: false,
            pending: Option.getOrNull(Option.none()),
            reviewing: false,
            outcome: { _tag: 'quota' },
        })
        const result = status(repository)
        expect(result.status).toBe(0)
        expect(result.stdout).toBe('spec\tb\tpaused\tquota\nbuild\ta\tpaused\tquota\n')
    }),
)

it('[sc:3bf9387d] preserves the empty unfiltered listing', (context) => {
    const { repository } = repositoryFixture(context)
    const result = status(repository)
    expect(result.status).toBe(0)
    expect(result.stdout).toBe('no runs recorded\n')
})
