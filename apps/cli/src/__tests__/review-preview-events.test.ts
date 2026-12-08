import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

import { expect, it } from '@effect/vitest'
import { runBuild } from '@loopfab/build'
import { Quota } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Effect } from 'effect'

import { runIssue } from '../run.ts'

import { repositoryFixture, write } from './fixture.ts'

const sandbox = makeSandboxFake({ scripts: [{ argv: ['git'], reply: {} }] }).layer

it.effect('emits a structured preview on JSON stdout and a human summary on stderr', (context) =>
    Effect.gen(function* () {
        const { repository, request, git } = repositoryFixture(context)
        write(repository, '.loopfab/config.yaml', "version: 1\nreview:\n  exclude: ['src/generated/**']\n")
        write(repository, '.loopfab/review/rules/errors.md', "---\npaths: ['src/**']\n---\nErrors carry context.\n")
        git('add', '.loopfab')
        git('commit', '-m', 'review config')
        const reviewBase = git('rev-parse', 'HEAD')
        yield* runIssue(request, (input) =>
            runBuild({ ...input, bindAgent: () => makeAgentFake(() => Effect.fail(new Quota())) }),
        )
        git('switch', '-c', 'loopfab/build/fix-widget')
        write(repository, 'src/app.ts', 'one\n')
        write(repository, 'src/generated/api.ts', 'generated\n')
        git('add', 'src')
        git('commit', '-m', 'build')
        const head = git('rev-parse', 'HEAD')
        git('switch', '-')
        const result = spawnSync(
            'node',
            [join(import.meta.dirname, '..', 'main.ts'), 'review', 'fix-widget', '--preview', '--json'],
            {
                cwd: repository,
                encoding: 'utf8',
                timeout: 5000,
            },
        )
        expect(result.status).toBe(0)
        expect(result.stderr).toContain('review: fix-widget')
        expect(JSON.parse(result.stdout)).toMatchObject({
            type: 'command.ended',
            stage: 'review',
            workItem: 'fix-widget',
            data: {
                outcome: 'preview',
                exitCode: 0,
                preview: {
                    base: reviewBase,
                    head,
                    rules: ['errors'],
                    files: [
                        { _tag: 'reviewed', file: { path: 'src/app.ts' }, rules: ['errors'] },
                        { _tag: 'skipped', file: { path: 'src/generated/api.ts' }, reason: 'excluded' },
                    ],
                    groups: [{ files: ['src/app.ts'], lines: 1, rules: ['errors'] }],
                },
            },
        })
    }).pipe(Effect.provide(sandbox)),
)
