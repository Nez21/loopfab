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
    return spawnSync(process.execPath, [main, 'status', ...args], {
        cwd: repository,
        encoding: 'utf8',
        env: { ...process.env, FORCE_COLOR: '0' },
    })
}

function record(repository: string, stage: string, id: string, progress: object) {
    return Effect.gen(function* () {
        const state = yield* RunState
        const files = new Map([
            [
                stage === 'workflow' ? 'workflow.json' : 'progress.json',
                new TextEncoder().encode(JSON.stringify(progress)),
            ],
        ])

        yield* state.save(id, { status: 'paused', checkpoint: Option.none(), files }, Option.none())
    }).pipe(Effect.provide(makeGitRunState(repository, stage)))
}

function buildProgress(base: string) {
    return {
        version: 1,
        base,
        issue: 'fixture',
        checks: [],
        pending: Option.getOrNull(Option.none()),
        candidates: [],
        outcome: { _tag: 'quota' },
    }
}

function specProgress(base: string) {
    return {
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
}

it.effect(
    '[sc:4e497192] filters each stage in unfiltered order',
    (context) =>
        Effect.gen(function* () {
            const { repository, base } = repositoryFixture(context)
            yield* record(repository, 'spec', 'a', specProgress(base))
            yield* record(repository, 'build', 'a', buildProgress(base))
            yield* record(repository, 'build', 'b', buildProgress(base))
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
        const { repository, base } = repositoryFixture(context)
        yield* record(repository, 'build', 'a', buildProgress(base))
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

function topLevelSection(stdout: string, stage: string) {
    const section = stdout
        .trimEnd()
        .split('\n\n')
        .find((part) => part.startsWith('run: a\nstage: ' + stage + '\n'))
    expect(section).toBeDefined()

    return section + '\n'
}

it.effect('[sc:12c05bf3] shows only the top-level build for an ID', (context) =>
    Effect.gen(function* () {
        const { repository, base } = repositoryFixture(context)
        yield* record(repository, 'build', 'a', buildProgress(base))
        yield* record(repository, 'spec', 'a', specProgress(base))
        yield* record(repository, 'build-feedback-1', 'a', buildProgress(base))

        const full = status(repository, 'a')
        const result = status(repository, 'a', '--stage', 'build')
        expect(result.status).toBe(0)
        expect(result.stdout).toBe(topLevelSection(full.stdout, 'build'))
        expect(result.stdout.split('\n')).toEqual(
            expect.arrayContaining([
                'run: a',
                'stage: build',
                'status: paused',
                'history: git log refs/loopfab/runs/build/a',
            ]),
        )
        expect(result.stdout).not.toContain('stage: spec')
        expect(result.stdout).not.toContain('feedback build 1:')
    }),
)

it.effect('[sc:6cc1c35f] shows the workflow with step summaries for an ID', (context) =>
    Effect.gen(function* () {
        const { repository, base } = repositoryFixture(context)
        yield* record(repository, 'build', 'a', buildProgress(base))
        yield* record(repository, 'fix-build-1', 'a', buildProgress(base))
        yield* record(repository, 'workflow', 'a', {
            version: 1,
            workflow: 'fix',
            base,
            issue: 'fixture',
            steps: [{ step: 'build', stage: 'build', namespace: 'fix-build-1', outcome: 'quota' }],
        })

        const full = status(repository, 'a')
        const result = status(repository, 'a', '--stage', 'workflow')
        expect(result.status).toBe(0)
        expect(result.stdout).toBe(topLevelSection(full.stdout, 'workflow'))
        expect(result.stdout.split('\n')).toEqual(expect.arrayContaining(['stage: workflow', 'workflow: fix']))
        expect(result.stdout).toContain('history: git log refs/loopfab/runs/fix-build-1/a')
        expect(result.stdout).not.toContain('step build (fix-build-1):')
        expect(result.stdout).not.toContain('stage: build')
    }),
)

it.effect('[sc:7d2a336f] diagnoses a missing stage for a known ID', (context) =>
    Effect.gen(function* () {
        const { repository, base } = repositoryFixture(context)
        yield* record(repository, 'build', 'a', buildProgress(base))

        expect(status(repository, 'a', '--stage', 'review')).toMatchObject({
            status: 1,
            stderr: 'no review run recorded for a\n',
            stdout: '',
        })
    }),
)

it.effect('[sc:c59c29ff] diagnoses an unknown ID with stage selection', (context) =>
    Effect.gen(function* () {
        const { repository, base } = repositoryFixture(context)
        yield* record(repository, 'build', 'a', buildProgress(base))

        expect(status(repository, 'missing', '--stage', 'build')).toMatchObject({
            status: 1,
            stderr: 'no run recorded for missing\n',
            stdout: '',
        })
    }),
)

it.effect('[sc:0c93092a] preserves the unfiltered listing', (context) =>
    Effect.gen(function* () {
        const { repository, base } = repositoryFixture(context)
        yield* record(repository, 'build', 'a', buildProgress(base))
        yield* record(repository, 'spec', 'b', specProgress(base))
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
