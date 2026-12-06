import { describe, expect, it } from '@effect/vitest'
import { runBuild } from '@loopfab/build'
import { AgentError, Quota } from '@loopfab/contracts'
import type { Agent } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { runSpec } from '@loopfab/spec'
import { Effect, Option } from 'effect'

import type { Build } from '../run.ts'
import { runIssue } from '../run.ts'
import { specIssue } from '../spec.ts'
import type { SpecStation } from '../spec.ts'
import { showStatus } from '../status.ts'

import { buildFake, repositoryFixture, temporaryDirectory, write } from './fixture.ts'

const sandbox = makeSandboxFake({
    scripts: [
        { argv: ['git'], reply: {} },
        { argv: ['rm'], reply: {} },
    ],
}).layer

const station =
    (turn: Agent['Service']['run']): Build =>
    (input) =>
        runBuild({ ...input, bindAgent: () => makeAgentFake(turn) })

const quota = station(() => Effect.fail(new Quota()))
const crash = station(() => Effect.fail(new AgentError({ reason: 'runtime' })))
const specQuota: SpecStation = (input) =>
    runSpec({ ...input, bindAgent: () => makeAgentFake(() => Effect.fail(new Quota())) })

const noChanges = buildFake((input) => ({ _tag: 'no-changes', id: input.workItem.id, base: input.base, checks: [] }))

describe('recorded runs', () => {
    it.effect('continues a paused run from its base despite a moved HEAD and a dirty worktree', (context) =>
        Effect.gen(function* () {
            const { git, repository, request, base } = repositoryFixture(context)
            const first = yield* runIssue(request, quota)

            expect(first).toMatchObject({ resumed: false, result: { outcome: { _tag: 'quota' } } })
            write(repository, 'moved.txt', 'moved\n')
            git('add', 'moved.txt')
            git('commit', '-m', 'moved')
            write(repository, 'tracked.txt', 'dirty\n')

            const second = yield* runIssue(request, noChanges.build)

            expect(second.resumed).toBe(true)
            expect(noChanges.inputs.at(-1)?.base).toBe(base)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses a finished run and names its outcome', (context) =>
        Effect.gen(function* () {
            const { request } = repositoryFixture(context)
            yield* runIssue(request, crash)

            const error = yield* Effect.flip(runIssue(request, noChanges.build))

            expect(error.reason).toContain('run fix-widget already finished (agent-error: runtime)')
            expect(error.reason).toContain('git update-ref -d refs/loopfab/runs/build/fix-widget')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses to continue a run whose issue changed', (context) =>
        Effect.gen(function* () {
            const { repository, request } = repositoryFixture(context)
            yield* runIssue(request, quota)
            write(repository, 'issues/fix-widget.md', 'Fix the widget differently.\n')

            const error = yield* Effect.flip(runIssue(request, noChanges.build))

            expect(error.reason).toBe('the issue changed since run fix-widget started')
        }).pipe(Effect.provide(sandbox)),
    )
})

describe('showStatus', () => {
    it.effect('lists runs with their status and outcome', (context) =>
        Effect.gen(function* () {
            const { git, repository, request } = repositoryFixture(context)

            expect(yield* showStatus(repository, Option.none())).toEqual(['no runs recorded'])

            yield* runIssue(request, quota)
            git('add', 'issues')
            git('commit', '-m', 'issue')
            write(repository, 'issues/other.md', 'Another.\n')
            yield* runIssue({ ...request, issue: 'issues/other.md' }, crash)

            expect(yield* showStatus(repository, Option.none())).toEqual([
                'build\tfix-widget\tpaused\tquota',
                'build\tother\tfinished\tagent-error: runtime',
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('shows one run with the commands that show its history', (context) =>
        Effect.gen(function* () {
            const { repository, request, base } = repositoryFixture(context)
            yield* runIssue(request, quota)

            expect(yield* showStatus(repository, Option.some('fix-widget'))).toEqual([
                'run: fix-widget',
                'stage: build',
                'status: paused',
                `base: ${base}`,
                'checkpoint: none',
                'outcome: quota',
                'history: git log refs/loopfab/runs/build/fix-widget',
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('lists and shows the runs of every stage', (context) =>
        Effect.gen(function* () {
            const { repository, request, base } = repositoryFixture(context)
            const { check: _check, maxRepairs: _maxRepairs, ...agent } = request
            yield* runIssue(request, quota)
            yield* specIssue(
                {
                    ...agent,
                    checkTimeoutSeconds: Option.some(1),
                    maxRepairs: Option.some(0),
                    maxQuestionRounds: Option.some(1),
                    answers: Option.none(),
                },
                specQuota,
            )

            expect(yield* showStatus(repository, Option.none())).toEqual([
                'build\tfix-widget\tpaused\tquota',
                'spec\tfix-widget\tpaused\tquota',
            ])
            expect(yield* showStatus(repository, Option.some('fix-widget'))).toEqual([
                'run: fix-widget',
                'stage: build',
                'status: paused',
                `base: ${base}`,
                'checkpoint: none',
                'outcome: quota',
                'history: git log refs/loopfab/runs/build/fix-widget',
                '',
                'run: fix-widget',
                'stage: spec',
                'status: paused',
                `base: ${base}`,
                'checkpoint: none',
                'outcome: quota',
                'history: git log refs/loopfab/runs/spec/fix-widget',
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('fails for an unknown run and outside a repository', (context) =>
        Effect.gen(function* () {
            const { repository } = repositoryFixture(context)

            expect(yield* Effect.flip(showStatus(repository, Option.some('missing')))).toMatchObject({
                _tag: 'UnknownRun',
                id: 'missing',
            })
            expect(yield* Effect.flip(showStatus(temporaryDirectory(context), Option.none()))).toMatchObject({
                _tag: 'Refused',
            })
        }),
    )
})
