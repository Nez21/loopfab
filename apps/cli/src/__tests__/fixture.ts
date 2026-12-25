import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { BuildInput, BuildOutcome } from '@loopfab/build'
import { Effect, Option, Redacted } from 'effect'
import type { TestContext } from 'vitest'

import type { RunRequest } from '../request.ts'
import type { Build } from '../run.ts'

export const IMAGE = `agent@sha256:${'0'.repeat(64)}`

export function temporaryDirectory(context: TestContext): string {
    const directory = mkdtempSync(join(tmpdir(), 'loopfab-cli-test-'))
    context.onTestFinished(() => rmSync(directory, { force: true, recursive: true }))

    return directory
}

export function write(root: string, path: string, contents: string) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), contents)
}

export function repositoryFixture(context: TestContext) {
    const repository = temporaryDirectory(context)
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim()
    git('init', '--initial-branch=main', '--template=')
    git('config', 'user.name', 'Fixture Author')
    git('config', 'user.email', 'author@example.test')
    git('config', 'commit.gpgSign', 'false')
    write(repository, 'tracked.txt', 'base\n')
    write(repository, 'openspec/config.yaml', 'schema: spec-driven\n')
    git('add', '.')
    git('commit', '-m', 'base')
    write(repository, 'issues/fix-widget.md', 'Fix the widget.\n')

    const request: RunRequest = {
        cwd: repository,
        issue: 'issues/fix-widget.md',
        check: { command: Option.some('node --test'), timeoutSeconds: Option.some(1) },
        maxRepairs: Option.some(2),
        feedback: Option.none(),
        baseUrl: 'https://api.example/v1',
        model: Option.some('model-a'),
        key: Option.some(Redacted.make('secret-key')),
        agentImage: Option.some(IMAGE),
        checkImage: Option.none(),
        agentTimeoutSeconds: Option.some(60),
        dns: Option.none(),
        dnsAllowPrivate: false,
    }

    return { repository, git, request, base: git('rev-parse', 'HEAD') }
}

export function buildFake(outcome: (input: BuildInput) => ReturnType<Build> | BuildOutcome) {
    const inputs: BuildInput[] = []

    const build: Build = (input) => {
        inputs.push(input)
        const result = outcome(input)

        return Effect.isEffect(result) ? result : Effect.succeed(result)
    }

    return { build, inputs }
}
