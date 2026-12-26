import { describe, expect, it } from '@effect/vitest'
import { issueDigest } from '@loopfab/build'
import { RunState } from '@loopfab/contracts'
import type { RunStatus } from '@loopfab/contracts'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { makeGitRunState } from '@loopfab/state-gitref'
import { Effect, Option } from 'effect'

import { feedbackNamespace, withFeedback } from '../feedback.ts'
import type { RunRequest } from '../request.ts'
import { runIssue } from '../run.ts'
import { showStatus } from '../status.ts'

import { buildFake, repositoryFixture } from './fixture.ts'

const sandbox = makeSandboxFake().layer
const ISSUE = 'Fix the widget.\n'
const FEEDBACK = 'Rename the helper.\n'
const BRANCH = 'loopfab/build/fix-widget'

const noChanges = { _tag: 'no-changes', id: 'fix-widget', base: 'b'.repeat(40), checks: [], candidates: [] } as const

const fixtureWithBuild = (context: Parameters<typeof repositoryFixture>[0]) => {
    const fixture = repositoryFixture(context)
    const head = fixture.git('commit-tree', fixture.base + '^{tree}', '-p', fixture.base, '-m', 'built')
    fixture.git('update-ref', 'refs/heads/' + BRANCH, head)

    return { ...fixture, head, feedbackRequest: { ...fixture.request, feedback: Option.some(FEEDBACK) } }
}

const seedRound = (repository: string, round: number, status: RunStatus, base: string, issue: string) =>
    Effect.gen(function* () {
        const state = yield* RunState
        const progress = `{"version":1,"base":"${base}","issue":"${issue}","checks":[],"pending":null,"candidates":[],"outcome":null}`
        const files = new Map([['progress.json', new TextEncoder().encode(progress)]])
        yield* state.save('fix-widget', { status, checkpoint: Option.none(), files }, Option.none())
    }).pipe(Effect.provide(makeGitRunState(repository, feedbackNamespace(round))))

const refusalOf = (request: RunRequest) =>
    runIssue(request, buildFake(() => noChanges).build).pipe(
        Effect.flip,
        Effect.map((error) => (error._tag === 'Refused' ? error.reason : error._tag)),
    )

describe('loopfab build --feedback', () => {
    it.effect('builds a first round on the published build with the feedback in the prompt', (context) =>
        Effect.gen(function* () {
            const { feedbackRequest, head } = fixtureWithBuild(context)
            const fake = buildFake(() => noChanges)

            const ran = yield* runIssue(feedbackRequest, fake.build)

            expect(fake.inputs).toHaveLength(1)
            expect(fake.inputs[0]).toMatchObject({
                base: head,
                replaces: Option.some(head),
                message: 'loopfab: fix-widget feedback 1',
                workItem: { id: 'fix-widget', body: withFeedback(ISSUE, FEEDBACK) },
            })
            expect(ran).toMatchObject({ round: Option.some(1), resumed: false })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('starts the next round after a finished one', (context) =>
        Effect.gen(function* () {
            const { repository, feedbackRequest, head, base } = fixtureWithBuild(context)
            yield* seedRound(repository, 1, 'finished', base, 'old')
            const fake = buildFake(() => noChanges)

            const ran = yield* runIssue(feedbackRequest, fake.build)

            expect(fake.inputs[0]).toMatchObject({ base: head, message: 'loopfab: fix-widget feedback 2' })
            expect(ran).toMatchObject({ round: Option.some(2), resumed: false })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('continues an unfinished round from its recorded base', (context) =>
        Effect.gen(function* () {
            const { repository, feedbackRequest, base, git } = fixtureWithBuild(context)
            yield* seedRound(repository, 1, 'paused', base, issueDigest(withFeedback(ISSUE, FEEDBACK)))
            git('add', '.')
            git('commit', '-m', 'unrelated')
            const fake = buildFake(() => noChanges)

            const ran = yield* runIssue(feedbackRequest, fake.build)

            expect(fake.inputs[0]).toMatchObject({
                base,
                message: 'loopfab: fix-widget feedback 1',
                replaces: Option.some(base),
            })
            expect(ran).toMatchObject({ round: Option.some(1), resumed: true })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses an unfinished round started with other feedback', (context) =>
        Effect.gen(function* () {
            const { repository, feedbackRequest, base } = fixtureWithBuild(context)
            yield* seedRound(repository, 1, 'paused', base, issueDigest(withFeedback(ISSUE, 'Other.\n')))

            expect(yield* refusalOf(feedbackRequest)).toBe(
                'the issue or feedback changed since feedback build 1 of fix-widget started',
            )
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses feedback when nothing was built', (context) =>
        Effect.gen(function* () {
            const { request } = repositoryFixture(context)

            expect(yield* refusalOf({ ...request, feedback: Option.some(FEEDBACK) })).toBe(
                `nothing to build feedback on: ${BRANCH} does not exist`,
            )
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('shows feedback rounds in status with their own history ref', (context) =>
        Effect.gen(function* () {
            const { repository, base } = fixtureWithBuild(context)
            yield* seedRound(repository, 1, 'finished', base, 'one')
            yield* seedRound(repository, 2, 'paused', base, 'two')

            const lines = yield* showStatus(repository, Option.some('fix-widget'))

            expect(lines).toContain('feedback build 1:')
            expect(lines).toContain('feedback build 2:')
            expect(lines).toContain('history: git log refs/loopfab/runs/build-feedback-1/fix-widget')
            expect(lines).toContain('history: git log refs/loopfab/runs/build-feedback-2/fix-widget')
            expect(lines.indexOf('feedback build 1:')).toBeLessThan(lines.indexOf('feedback build 2:'))
        }),
    )
})
