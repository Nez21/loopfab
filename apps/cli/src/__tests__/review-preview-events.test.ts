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
        const { repository, request, base, git } = repositoryFixture(context)
        yield* runIssue(request, (input) =>
            runBuild({ ...input, bindAgent: () => makeAgentFake(() => Effect.fail(new Quota())) }),
        )
        git('switch', '-c', 'loopfab/build/fix-widget')
        write(repository, 'src/app.ts', 'one\n')
        git('add', 'src/app.ts')
        git('commit', '-m', 'build')
        const head = git('rev-parse', 'HEAD')
        git('switch', '-')
        const result = spawnSync(
            'node',
            [join(import.meta.dirname, '..', 'main.ts'), 'review', 'fix-widget', '--preview', '--json'],
            {
                cwd: repository,
                encoding: 'utf8',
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
                preview: { base, head, files: [{ file: { path: 'src/app.ts' } }] },
            },
        })
    }).pipe(Effect.provide(sandbox)),
)
