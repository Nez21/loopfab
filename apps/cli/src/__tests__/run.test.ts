import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { BuildFailure } from '@loopfab/build'
import { HostUnsupported, Sandbox } from '@loopfab/sandbox'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Effect, Layer, Option, Redacted } from 'effect'

import type { RunRequest } from '../request.ts'
import { runIssue } from '../run.ts'
import { summary } from '../summary.ts'

import { IMAGE, buildFake, repositoryFixture, temporaryDirectory, write } from './fixture.ts'

const exited = {
    _tag: 'exited',
    exitCode: 0,
    stdout: 'tests passed\n',
    stderr: 'warning\n',
    stdoutTruncated: false,
    stderrTruncated: true,
} as const

const published = (id: string, base: string) =>
    ({
        _tag: 'published',
        id,
        base,
        branch: `loopfab/${id}`,
        commit: 'c'.repeat(40),
        check: exited,
        checks: [exited],
    }) as const

const sandbox = makeSandboxFake().layer

describe('runIssue', () => {
    it.effect('runs one build from HEAD and reports a published branch', (context) =>
        Effect.gen(function* () {
            const { repository, request, base } = repositoryFixture(context)
            const fake = buildFake((input) => published(input.workItem.id, input.base))

            const ran = yield* runIssue(request, fake.build)

            expect(fake.inputs).toHaveLength(1)
            const [input] = fake.inputs
            expect(input).toMatchObject({
                repository,
                base,
                workItem: { id: 'fix-widget', body: 'Fix the widget.\n' },
                identity: { name: 'Fixture Author', email: 'author@example.test' },
                checkImage: IMAGE,
                check: request.check,
                agentVm: {
                    image: IMAGE,
                    allow: [{ host: 'api.example', port: 443 }],
                    secret: { env: 'OPENAI_API_KEY', host: 'api.example' },
                },
            })
            expect(input?.agentVm.dns).toBeUndefined()
            expect(ran.report).toBe(join(repository, '.git', 'loopfab', 'runs', 'fix-widget-19700101T000000Z'))
            expect(input?.maxRepairs).toBe(2)
            expect(JSON.parse(readFileSync(join(ran.report, 'outcome.json'), 'utf8'))).toEqual({
                _tag: 'published',
                id: 'fix-widget',
                base,
                branch: 'loopfab/fix-widget',
                commit: 'c'.repeat(40),
                checks: [{ _tag: 'exited', exitCode: 0, stdoutTruncated: false, stderrTruncated: true }],
            })
            expect(readFileSync(join(ran.report, 'check-1.stdout'), 'utf8')).toBe('tests passed\n')
            expect(readFileSync(join(ran.report, 'check-1.stderr'), 'utf8')).toBe('warning\n')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('numbers each check of a repaired run in the report', (context) =>
        Effect.gen(function* () {
            const { request } = repositoryFixture(context)
            const failed = { ...exited, exitCode: 1, stdout: 'first\n', stderr: 'boom\n' }
            const fake = buildFake((input) => ({
                ...published(input.workItem.id, input.base),
                checks: [failed, exited],
            }))

            const ran = yield* runIssue({ ...request, maxRepairs: 1 }, fake.build)

            expect(fake.inputs[0]?.maxRepairs).toBe(1)
            const outcome = JSON.parse(readFileSync(join(ran.report, 'outcome.json'), 'utf8'))
            expect(outcome.checks.map((check: { exitCode: number }) => check.exitCode)).toEqual([1, 0])
            expect(readFileSync(join(ran.report, 'check-1.stdout'), 'utf8')).toBe('first\n')
            expect(readFileSync(join(ran.report, 'check-1.stderr'), 'utf8')).toBe('boom\n')
            expect(readFileSync(join(ran.report, 'check-2.stdout'), 'utf8')).toBe('tests passed\n')
            expect(summary(ran.result)).toBe(`published loopfab/fix-widget at ${'c'.repeat(40)} after 1 repair`)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('passes the API port, DNS resolver and check image to the build', (context) =>
        Effect.gen(function* () {
            const { request } = repositoryFixture(context)
            const fake = buildFake((input) => ({
                _tag: 'no-changes',
                id: input.workItem.id,
                base: input.base,
                checks: [],
            }))
            const checkImage = `check@sha256:${'1'.repeat(64)}`

            yield* runIssue(
                {
                    ...request,
                    baseUrl: 'https://api.example:8443/v1',
                    dns: Option.some('100.100.100.100'),
                    dnsAllowPrivate: true,
                    checkImage: Option.some(checkImage),
                },
                fake.build,
            )

            expect(fake.inputs[0]).toMatchObject({
                checkImage,
                agentVm: {
                    allow: [{ host: 'api.example', port: 8443 }],
                    dns: { nameservers: ['100.100.100.100'], rebindProtection: false },
                },
            })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('reports a build failure', (context) =>
        Effect.gen(function* () {
            const { request } = repositoryFixture(context)
            const failure = new BuildFailure({
                phase: 'intake',
                operation: 'fetch-bundle',
                exitCode: 128,
                detail: 'bad',
            })
            const fake = buildFake(() => Effect.fail(failure))

            const ran = yield* runIssue(request, fake.build)

            expect(ran.result).toEqual({ _tag: 'failed', failure })
            expect(JSON.parse(readFileSync(join(ran.report, 'failure.json'), 'utf8'))).toEqual({
                phase: 'intake',
                operation: 'fetch-bundle',
                exitCode: 128,
                detail: 'bad',
            })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('accepts a modified tracked issue file as the only change', (context) =>
        Effect.gen(function* () {
            const { git, repository, request } = repositoryFixture(context)
            git('add', 'issues/fix-widget.md')
            git('commit', '-m', 'issue')
            write(repository, 'issues/fix-widget.md', 'Fix the widget properly.\n')
            const fake = buildFake((input) => ({
                _tag: 'no-changes',
                id: input.workItem.id,
                base: input.base,
                checks: [],
            }))

            yield* runIssue(request, fake.build)

            expect(fake.inputs[0]?.workItem.body).toBe('Fix the widget properly.\n')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('uses the frontmatter ID and accepts an issue outside the repository', (context) =>
        Effect.gen(function* () {
            const { repository, request } = repositoryFixture(context)
            rmSync(join(repository, 'issues'), { recursive: true })
            const outside = temporaryDirectory(context)
            write(outside, 'anything.md', '---\nid: from-frontmatter\n---\nBody\n')
            const fake = buildFake((input) => ({ _tag: 'quota', id: input.workItem.id, base: input.base, checks: [] }))

            const ran = yield* runIssue({ ...request, issue: join(outside, 'anything.md') }, fake.build)

            expect(fake.inputs[0]?.workItem.id).toBe('from-frontmatter')
            expect(JSON.parse(readFileSync(join(ran.report, 'outcome.json'), 'utf8'))).toMatchObject({ _tag: 'quota' })
        }).pipe(Effect.provide(sandbox)),
    )
})

type Setup = (fixture: ReturnType<typeof repositoryFixture>) => Partial<RunRequest> | void

const refusals: readonly (readonly [string, Setup, string])[] = [
    ['a dirty tracked file', ({ repository }) => write(repository, 'tracked.txt', 'changed\n'), 'uncommitted'],
    ['an untracked file', ({ repository }) => write(repository, 'extra.txt', 'new\n'), 'uncommitted'],
    ['a missing key', () => ({ key: Option.none() }), 'set OPENAI_API_KEY'],
    ['a plain HTTP base URL', () => ({ baseUrl: 'http://api.example/v1' }), 'https'],
    ['credentials in the base URL', () => ({ baseUrl: 'https://user:pass@api.example/v1' }), 'credentials'],
    ['a DNS name as resolver', () => ({ dns: Option.some('dns.example') }), '--dns'],
    ['private answers without a resolver', () => ({ dnsAllowPrivate: true }), '--dns'],
    ['a missing issue file', () => ({ issue: 'missing.md' }), 'cannot read'],
    ['an empty issue', ({ repository }) => write(repository, 'issues/fix-widget.md', ''), 'empty-body'],
    ['an existing branch', ({ git }) => void git('branch', 'loopfab/fix-widget'), 'already exists'],
    [
        'a submodule',
        ({ git, base }) => {
            git('update-index', '--add', '--cacheinfo', `160000,${base},vendor`)
            git('commit', '-m', 'submodule')
        },
        'submodules',
    ],
]

describe('runIssue refusals', () => {
    it.effect.each(refusals)('refuses %s before the build', ([, setup, reason], context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const overrides = setup(fixture) ?? {}
            const fake = buildFake(() => Effect.die('unreachable'))

            const error = yield* runIssue({ ...fixture.request, ...overrides }, fake.build).pipe(Effect.flip)

            expect(error._tag).toBe('Refused')
            expect(error.reason).toContain(reason)
            expect(fake.inputs).toEqual([])
            expect(existsSync(join(fixture.repository, '.git', 'loopfab'))).toBe(false)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses outside a Git repository', (context) =>
        Effect.gen(function* () {
            const { request } = repositoryFixture(context)
            const outside = temporaryDirectory(context)
            write(outside, 'issue.md', 'Body\n')

            const error = yield* runIssue(
                { ...request, cwd: outside, issue: 'issue.md' },
                buildFake(() => Effect.die('unreachable')).build,
            ).pipe(Effect.flip)

            expect(error.reason).toBe('not inside a Git repository')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses a host without microVM support', (context) =>
        Effect.gen(function* () {
            const { request } = repositoryFixture(context)
            const fake = makeSandboxFake()
            const unsupported = Layer.succeed(Sandbox, {
                ...fake.service,
                preflight: Effect.fail(new HostUnsupported({ reason: 'no KVM' })),
            })

            const error = yield* runIssue(request, buildFake(() => Effect.die('unreachable')).build).pipe(
                Effect.flip,
                Effect.provide(unsupported),
            )

            expect(error.reason).toBe('host: no KVM')
        }),
    )

    it.effect('never puts the key in a refusal', (context) =>
        Effect.gen(function* () {
            const { request } = repositoryFixture(context)

            const error = yield* runIssue(
                { ...request, key: Option.some(Redacted.make('secret-key')), baseUrl: 'http://x' },
                buildFake(() => Effect.die('unreachable')).build,
            ).pipe(Effect.flip)

            expect(JSON.stringify(error)).not.toContain('secret-key')
        }).pipe(Effect.provide(sandbox)),
    )
})
