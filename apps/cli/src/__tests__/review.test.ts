import { describe, expect, it } from '@effect/vitest'
import { runBuild } from '@loopfab/build'
import { Quota } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Effect } from 'effect'
import type { TestContext } from 'vitest'

import { previewReview } from '../review.ts'
import type { Build } from '../run.ts'
import { runIssue } from '../run.ts'

import { repositoryFixture, write } from './fixture.ts'

const sandbox = makeSandboxFake({
    scripts: [
        { argv: ['git'], reply: {} },
        { argv: ['rm'], reply: {} },
    ],
}).layer

const quota: Build = (input) => runBuild({ ...input, bindAgent: () => makeAgentFake(() => Effect.fail(new Quota())) })

const BRANCH = 'loopfab/build/fix-widget'

const recordedFixture = (context: TestContext, baseFiles: Readonly<Record<string, string>> = {}) =>
    Effect.gen(function* () {
        const fixture = repositoryFixture(context)
        const { git, repository } = fixture

        for (const [path, contents] of Object.entries(baseFiles)) {
            write(repository, path, contents)
        }

        git('add', '--all', '--', ':!issues')
        git('commit', '--quiet', '--allow-empty', '-m', 'base files')
        const base = git('rev-parse', 'HEAD')
        yield* runIssue(fixture.request, quota)

        const publish = (files: Readonly<Record<string, string>>) => {
            git('switch', '--quiet', '-c', BRANCH)

            for (const [path, contents] of Object.entries(files)) {
                write(repository, path, contents)
            }

            git('add', '--all', '--', ':!issues')
            git('commit', '--quiet', '-m', 'build')
            const head = git('rev-parse', 'HEAD')
            git('switch', '--quiet', '-')

            return head
        }

        return { ...fixture, base, publish }
    })

describe('loopfab review --preview', () => {
    it.effect('prints the plan of the recorded base against the build branch', (context) =>
        Effect.gen(function* () {
            const { repository, base, publish } = yield* recordedFixture(context, {
                '.loopfab/config.yaml': "version: 1\nreview:\n  exclude: ['src/generated/**']\n",
                '.loopfab/review/rules/errors.md': "---\npaths: ['src/**']\n---\nErrors carry context.\n",
            })
            const head = publish({
                'src/app.ts': 'one\ntwo\n',
                'src/generated/api.ts': 'api\n',
                '.env': 'TOKEN=x\n',
            })

            const lines = yield* previewReview(repository, 'fix-widget')

            expect(lines).toEqual([
                'review: fix-widget',
                `base: ${base}`,
                `head: ${head}`,
                'rules: errors',
                'files: 1 reviewed, 2 skipped',
                '  skip   .env: secret',
                '  review src/app.ts: 2 changed line(s), rules: errors',
                '  skip   src/generated/api.ts: excluded',
                'groups: 1',
                '  group 1: 1 file(s), 2 changed line(s), rules: errors',
                '    src/app.ts',
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('names the limit of a file too large to review', (context) =>
        Effect.gen(function* () {
            const { repository, publish } = yield* recordedFixture(context, {
                '.loopfab/config.yaml': 'version: 1\nreview:\n  maxFileLines: 2\n',
            })
            publish({ 'src/big.ts': 'one\ntwo\nthree\n', 'src/one.ts': 'one\n' })

            const lines = yield* previewReview(repository, 'fix-widget')

            expect(lines.slice(4)).toEqual([
                'files: 1 reviewed, 1 skipped',
                '  skip   src/big.ts: too-large (3 changed line(s), limit 2)',
                '  review src/one.ts: 1 changed line(s), rules: none',
                'groups: 1',
                '  group 1: 1 file(s), 1 changed line(s), rules: none',
                '    src/one.ts',
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses a work item without a build record', (context) =>
        Effect.gen(function* () {
            const { repository } = repositoryFixture(context)

            const refusal = yield* previewReview(repository, 'fix-widget').pipe(Effect.flip)

            expect(refusal).toMatchObject({ _tag: 'Refused', reason: 'no build run recorded for fix-widget' })
        }),
    )

    it.effect('refuses a work item without a build branch', (context) =>
        Effect.gen(function* () {
            const { repository } = yield* recordedFixture(context)

            const refusal = yield* previewReview(repository, 'fix-widget').pipe(Effect.flip)

            expect(refusal).toMatchObject({
                reason: `fix-widget has no published build: ${BRANCH} does not exist`,
            })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses an invalid rule with its path', (context) =>
        Effect.gen(function* () {
            const { repository, publish } = yield* recordedFixture(context, {
                '.loopfab/review/rules/bad.md': "---\npaths: ['**']\n---\n",
            })
            publish({ 'src/app.ts': 'app\n' })

            const refusal = yield* previewReview(repository, 'fix-widget').pipe(Effect.flip)

            expect(refusal).toMatchObject({ reason: '.loopfab/review/rules/bad.md: has no rule text' })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses an invalid work item id', (context) =>
        Effect.gen(function* () {
            const { repository } = repositoryFixture(context)

            const refusal = yield* previewReview(repository, '../x').pipe(Effect.flip)

            expect(refusal).toMatchObject({ reason: '../x is not a valid work item id' })
        }),
    )
})
