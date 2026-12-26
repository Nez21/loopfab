import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { CANDIDATE_REF } from '@loopfab/attempt'
import { EventReporter } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
import { makeSpecFake } from '@loopfab/contracts/testing'
import { CommandTimeout, CreateFailed, Sandbox } from '@loopfab/sandbox'
import type { Command, ExecResult } from '@loopfab/sandbox'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Effect, Layer, Option, Stream } from 'effect'
import type { TestContext } from 'vitest'

import { runArchive } from '../index.ts'
import type { ArchiveInput } from '../index.ts'

const IMAGE = `fixture@sha256:${'0'.repeat(64)}`
const BRANCH = 'loopfab/build/fixture'

type Files = Readonly<Record<string, string | undefined>>

const FIXTURE_FILES: Files = { 'specs/fixture/proposal.md': 'why\n' }

function repositoryFixture(context: TestContext, files = FIXTURE_FILES, format = 'sha1') {
    const repository = mkdtempSync(join(tmpdir(), 'loopfab-archive-test-'))
    context.onTestFinished(() => rmSync(repository, { force: true, recursive: true }))

    const git = (...args: string[]) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim()
    git('init', '--quiet', '--initial-branch=main', '--template=', `--object-format=${format}`)
    git('config', 'user.name', 'Fixture')
    git('config', 'user.email', 'fixture@example.test')
    git('config', 'commit.gpgSign', 'false')

    const apply = (changes: Files) => {
        for (const [path, contents] of Object.entries(changes)) {
            const target = join(repository, path)

            if (contents === undefined) {
                rmSync(target, { force: true })
            } else {
                mkdirSync(dirname(target), { recursive: true })
                writeFileSync(target, contents)
            }
        }

        git('add', '--all')
        git('commit', '--quiet', '--allow-empty', '-m', 'change')

        return git('rev-parse', 'HEAD')
    }

    apply({ 'src/app.js': 'app\n', ...files })
    const base = git('rev-parse', 'HEAD')
    git('branch', BRANCH, base)

    const candidate = (changes: Files) => {
        const commit = apply(changes)
        const path = join(repository, '.git', 'candidate.bundle')
        git('update-ref', CANDIDATE_REF, commit)
        git('bundle', 'create', '--quiet', path, CANDIDATE_REF, `^${base}`)
        git('update-ref', '-d', CANDIDATE_REF)
        git('reset', '--quiet', '--hard', base)

        return { commit, bytes: readFileSync(path) }
    }

    const input: ArchiveInput = {
        repository,
        base,
        id: 'fixture',
        branch: BRANCH,
        image: IMAGE,
        timeoutMs: 1000,
        tests: Option.none(),
        message: 'loopfab archive: fixture',
        identity: { name: 'Loopfab', email: 'loopfab@example.test', timestamp: 1_800_000_000 },
    }

    return { repository, base, git, candidate, input }
}

const ARCHIVED: Files = {
    'specs/fixture/proposal.md': undefined,
    'specs/archive/2026-12-07-fixture/proposal.md': 'why\n',
    'specs/main/spec.md': 'spec\n',
}

function sandboxFixture(
    base: string,
    candidate?: { readonly commit: string; readonly bytes: Buffer },
    run: (command: Command) => Effect.Effect<ExecResult, CommandTimeout> = () =>
        Effect.succeed({ exitCode: 0, stdout: 'archived', stderr: '', stdoutTruncated: false, stderrTruncated: false }),
) {
    const fake = makeSandboxFake({
        scripts: [
            {
                argv: ['git'],
                reply: (command) => {
                    const args = command.args ?? []

                    if (args.includes('write-tree')) {
                        return { stdout: candidate?.commit ?? base }
                    }

                    if (args.includes('log')) {
                        return { stdout: base }
                    }

                    return candidate && args.includes('commit-tree') ? { stdout: candidate.commit } : {}
                },
            },
            { argv: ['true'], reply: {} },
            { argv: ['rm'], reply: {} },
            { argv: ['sh'], reply: {} },
        ],
    })
    const commands: Command[] = []
    const sandbox = Layer.succeed(Sandbox, {
        ...fake.service,
        create: (spec) =>
            fake.service.create(spec).pipe(
                Effect.map((vm) => ({
                    ...vm,
                    exec: (command: Command) => {
                        if (command.cmd !== 'sh' || command.cwd !== '/work') {
                            return vm.exec(command)
                        }

                        commands.push(command)

                        return run(command)
                    },
                    listDirectory: (path: string) =>
                        candidate && path === '/tmp/loopfab'
                            ? Effect.succeed([
                                  { name: 'candidate.bundle', size: candidate.bytes.length, kind: 'file' as const },
                              ])
                            : vm.listDirectory(path),
                    readFile: (path: string) =>
                        candidate && path === '/tmp/loopfab/candidate.bundle'
                            ? Stream.make(candidate.bytes)
                            : vm.readFile(path),
                })),
            ),
    })

    return { layer: Layer.merge(sandbox, makeSpecFake()), events: fake.events, commands }
}

const ACCENTED_TEST = 'tests/acceptance/tést.test.js'
const OLD_TEST = 'tests/acceptance/old.test.js'
const TEST_FILES: Files = { 'tests/acceptance/a.test.js': 'a\n', 'tests/acceptance/b.test.js': 'b\n' }

function blobOf(fixture: ReturnType<typeof repositoryFixture>, contents: string) {
    const path = join(fixture.repository, '.blob')
    writeFileSync(path, contents)
    const blob = fixture.git('hash-object', path)
    rmSync(path)

    return blob
}

function testsFixture(
    fixture: ReturnType<typeof repositoryFixture>,
    { files = TEST_FILES, retired = {} }: { readonly files?: Files; readonly retired?: Record<string, string> } = {},
) {
    const { git, base } = fixture
    git('checkout', '--quiet', '-b', 'tests', base)

    for (const [path, contents] of Object.entries(files)) {
        mkdirSync(dirname(join(fixture.repository, path)), { recursive: true })
        writeFileSync(join(fixture.repository, path), contents ?? '')
    }

    git('add', '--all')
    git('commit', '--quiet', '--allow-empty', '-m', 'tests')
    const commit = git('rev-parse', 'HEAD')
    git('checkout', '--quiet', 'main')
    const listed = Object.keys(files).map((path) => {
        const [mode = '', , blob = ''] = git('ls-tree', '-z', commit, '--', path).split(/\s/u, 3)

        return { path, mode, blob }
    })

    const removed = Object.entries(retired).map(([path, contents]) => ({
        path,
        mode: '100644',
        blob: blobOf(fixture, contents),
    }))

    return Option.some({ commit, files: listed, retired: removed, message: 'loopfab tests: fixture' })
}

describe('archive station', () => {
    it.effect('archives the change and moves the build branch onto the archive commit', (context) =>
        Effect.gen(function* () {
            const { base, git, candidate, input } = repositoryFixture(context)
            const sandbox = sandboxFixture(base, candidate(ARCHIVED))
            const events: RunEvent[] = []
            const outcome = yield* runArchive(input).pipe(
                Effect.provide(sandbox.layer),
                Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
            )

            expect(outcome._tag).toBe('archived')
            expect(events.filter(({ type }) => type === 'check.started' || type === 'check.ended')).toEqual([
                { type: 'check.started', data: { name: 'archive' } },
                { type: 'check.ended', data: { name: 'archive', outcome: 'succeeded', exitCode: 0, durationMs: 0 } },
            ])
            const head = git('rev-parse', BRANCH)
            expect(outcome).toEqual({ _tag: 'archived', branch: BRANCH, commit: head, tests: 0, removed: 0 })
            expect(git('rev-parse', `${head}^`)).toBe(base)
            expect(git('log', '-1', '--format=%an <%ae>|%s', head)).toBe(
                'Loopfab <loopfab@example.test>|loopfab archive: fixture',
            )
            expect(
                git('diff', '--name-only', '--no-renames', base, head)
                    .split('\n')
                    .toSorted((left, right) => left.localeCompare(right)),
            ).toEqual([
                'specs/archive/2026-12-07-fixture/proposal.md',
                'specs/fixture/proposal.md',
                'specs/main/spec.md',
            ])
            expect(sandbox.commands).toEqual([
                expect.objectContaining({ args: ['-c', 'archive-spec fixture'], cwd: '/work', timeoutMs: 1000 }),
            ])
            expect(sandbox.events).toContainEqual(
                expect.objectContaining({ _tag: 'Created', spec: expect.objectContaining({ label: 'archive' }) }),
            )
            expect(sandbox.events).toContainEqual(
                expect.objectContaining({
                    _tag: 'Created',
                    spec: expect.objectContaining({ allow: [], secret: undefined }),
                }),
            )
        }),
    )

    it.effect('reports both check boundaries when archive VM creation fails', (context) =>
        Effect.gen(function* () {
            const { base, input } = repositoryFixture(context)
            const events: { source: EventSource; event: RunEvent }[] = []
            const failure = yield* runArchive(input).pipe(
                Effect.updateService(Sandbox, (sandbox) => ({
                    ...sandbox,
                    create: (spec) => Effect.fail(new CreateFailed({ vm: spec.label, message: 'unavailable' })),
                })),
                Effect.provide(sandboxFixture(base).layer),
                Effect.provideService(EventReporter, (source, event) =>
                    Effect.sync(() => void events.push({ source, event })),
                ),
                Effect.flip,
            )

            expect(failure).toMatchObject({ phase: 'capture', operation: 'create-vm' })
            expect(events).toEqual([
                { source: { vm: expect.any(String) }, event: { type: 'check.started', data: { name: 'archive' } } },
                {
                    source: events[0]?.source,
                    event: { type: 'check.ended', data: { name: 'archive', outcome: 'failed', durationMs: 0 } },
                },
            ])
        }),
    )

    it.effect('skips a build commit without the change folder and starts no VM', (context) =>
        Effect.gen(function* () {
            const { base, git, input } = repositoryFixture(context, {})
            const sandbox = sandboxFixture(base)

            expect(yield* runArchive(input).pipe(Effect.provide(sandbox.layer))).toEqual({ _tag: 'skipped' })
            expect(sandbox.events).toEqual([])
            expect(git('rev-parse', BRANCH)).toBe(base)
        }),
    )

    it.effect.each([
        [
            'exits non-zero',
            () =>
                Effect.succeed({
                    exitCode: 1,
                    stdout: '',
                    stderr: '1 of 2 tasks are not done',
                    stdoutTruncated: false,
                    stderrTruncated: false,
                }),
        ],
        [
            'times out',
            (command: Command) =>
                Effect.fail(
                    new CommandTimeout({
                        vm: 'archive',
                        command: command.cmd,
                        timeoutMs: 1000,
                        stdout: '',
                        stderr: 'slow',
                    }),
                ),
        ],
    ] as const)('reports a command that %s as archive-failed', ([label, run], context) =>
        Effect.gen(function* () {
            const { base, git, input } = repositoryFixture(context)
            const events: RunEvent[] = []
            const outcome = yield* runArchive(input).pipe(
                Effect.provide(sandboxFixture(base, undefined, run).layer),
                Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
            )
            expect(events).toEqual([
                { type: 'check.started', data: { name: 'archive' } },
                {
                    type: 'check.ended',
                    data:
                        label === 'exits non-zero'
                            ? { name: 'archive', outcome: 'failed', exitCode: 1, durationMs: 0 }
                            : { name: 'archive', outcome: 'timed-out', durationMs: 0 },
                },
            ])

            expect(outcome._tag).toBe('archive-failed')
            expect(git('rev-parse', BRANCH)).toBe(base)
        }),
    )

    it.effect.each([
        ['changes a path outside the prefixes', { ...ARCHIVED, 'src/app.js': 'hacked\n' }, 'src/app.js'],
        ['leaves the change folder', { 'specs/main/spec.md': 'spec\n' }, 'specs/fixture'],
    ] as const)('refuses an archive that %s', ([, changes, path], context) =>
        Effect.gen(function* () {
            const { base, git, candidate, input } = repositoryFixture(context)
            const outcome = yield* runArchive(input).pipe(
                Effect.provide(sandboxFixture(base, candidate(changes)).layer),
            )

            expect(outcome).toEqual({ _tag: 'invalid-candidate', path })
            expect(git('rev-parse', BRANCH)).toBe(base)
        }),
    )

    it.effect('refuses an archive that changes nothing', (context) =>
        Effect.gen(function* () {
            const { base, input } = repositoryFixture(context)

            expect(yield* runArchive(input).pipe(Effect.provide(sandboxFixture(base).layer))).toEqual({
                _tag: 'invalid-candidate',
            })
        }),
    )

    it.effect('reports a build branch that moved as branch-conflict', (context) =>
        Effect.gen(function* () {
            const { base, git, candidate, input } = repositoryFixture(context)
            const archived = candidate(ARCHIVED)
            git('commit', '--quiet', '--allow-empty', '-m', 'moved')
            const moved = git('rev-parse', 'HEAD')
            git('update-ref', `refs/heads/${BRANCH}`, moved)
            const outcome = yield* runArchive(input).pipe(Effect.provide(sandboxFixture(base, archived).layer))

            expect(outcome).toEqual({ _tag: 'branch-conflict' })
            expect(git('rev-parse', BRANCH)).toBe(moved)
        }),
    )

    it.effect.each([
        ['id', { id: 'Bad Id' }, 'validate-id'],
        ['base', { base: 'main' }, 'validate-base'],
        ['timeout', { timeoutMs: 0 }, 'validate-timeout'],
    ] as const)('rejects an invalid %s', ([, override, operation], context) =>
        Effect.gen(function* () {
            const { base, input } = repositoryFixture(context)
            const failure = yield* runArchive({ ...input, ...override }).pipe(
                Effect.provide(sandboxFixture(base).layer),
                Effect.flip,
            )

            expect(failure).toMatchObject({ _tag: 'StageFailure', phase: 'input', operation })
        }),
    )
})

describe('acceptance tests at archive', () => {
    it.effect('adds the tests in a commit on top of the archive commit', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = fixture.candidate(ARCHIVED)
            const tests = testsFixture(fixture)
            const sandbox = sandboxFixture(fixture.base, candidate)
            const outcome = yield* runArchive({ ...fixture.input, tests }).pipe(Effect.provide(sandbox.layer))
            const head = fixture.git('rev-parse', BRANCH)

            expect(outcome).toEqual({ _tag: 'archived', branch: BRANCH, commit: head, tests: 2, removed: 0 })
            expect(fixture.git('log', '-1', '--format=%s', head)).toBe('loopfab tests: fixture')
            expect(fixture.git('log', '-1', '--format=%s', `${head}^`)).toBe('loopfab archive: fixture')
            expect(fixture.git('show', `${head}:tests/acceptance/b.test.js`)).toBe('b')
            expect(fixture.git('show', `${head}:specs/main/spec.md`)).toBe('spec')
        }),
    )

    it.effect('adds the tests on the build commit when there is no change folder', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context, {})
            const tests = testsFixture(fixture, { files: { 'tests/acceptance/a.test.js': 'a\n' } })
            const sandbox = sandboxFixture(fixture.base)
            const outcome = yield* runArchive({ ...fixture.input, tests }).pipe(Effect.provide(sandbox.layer))
            const head = fixture.git('rev-parse', BRANCH)

            expect(outcome).toEqual({ _tag: 'archived', branch: BRANCH, commit: head, tests: 1, removed: 0 })
            expect(fixture.git('rev-parse', `${head}^`)).toBe(fixture.base)
            expect(sandbox.events).toEqual([])
        }),
    )

    it.effect('skips a test file the build commit already holds', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context, { 'tests/acceptance/a.test.js': 'a\n' })
            const tests = testsFixture(fixture, { files: { 'tests/acceptance/a.test.js': 'a\n' } })
            const sandbox = sandboxFixture(fixture.base)
            const outcome = yield* runArchive({ ...fixture.input, tests }).pipe(Effect.provide(sandbox.layer))

            expect(outcome).toEqual({ _tag: 'skipped' })
            expect(fixture.git('rev-parse', BRANCH)).toBe(fixture.base)
        }),
    )

    it.effect('refuses a test file the build commit holds with other content', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context, {
                ...FIXTURE_FILES,
                'tests/acceptance/a.test.js': 'other\n',
            })
            const tests = testsFixture(fixture, { files: { 'tests/acceptance/a.test.js': 'a\n' } })
            const sandbox = sandboxFixture(fixture.base)
            const outcome = yield* runArchive({ ...fixture.input, tests }).pipe(Effect.provide(sandbox.layer))

            expect(outcome).toEqual({ _tag: 'invalid-candidate', path: 'tests/acceptance/a.test.js' })
            expect(fixture.git('rev-parse', BRANCH)).toBe(fixture.base)
            expect(sandbox.events).toEqual([])
        }),
    )

    it.effect('removes a retired test file in the tests commit', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context, { [OLD_TEST]: 'old\n' })
            const tests = testsFixture(fixture, {
                files: { 'tests/acceptance/a.test.js': 'a\n' },
                retired: { [OLD_TEST]: 'old\n' },
            })
            const sandbox = sandboxFixture(fixture.base)
            const outcome = yield* runArchive({ ...fixture.input, tests }).pipe(Effect.provide(sandbox.layer))
            const head = fixture.git('rev-parse', BRANCH)

            expect(outcome).toEqual({ _tag: 'archived', branch: BRANCH, commit: head, tests: 1, removed: 1 })
            expect(fixture.git('ls-tree', '-r', '--name-only', head)).not.toContain(OLD_TEST)
            expect(fixture.git('show', `${head}:tests/acceptance/a.test.js`)).toBe('a')
        }),
    )

    it.effect('skips a retired test file the build commit no longer holds', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context, {})
            const tests = testsFixture(fixture, { files: {}, retired: { [OLD_TEST]: 'old\n' } })
            const sandbox = sandboxFixture(fixture.base)
            const outcome = yield* runArchive({ ...fixture.input, tests }).pipe(Effect.provide(sandbox.layer))

            expect(outcome).toEqual({ _tag: 'skipped' })
            expect(fixture.git('rev-parse', BRANCH)).toBe(fixture.base)
        }),
    )

    it.effect('refuses a retired test file the build commit holds with other content', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context, { [OLD_TEST]: 'changed\n' })
            const tests = testsFixture(fixture, { files: {}, retired: { [OLD_TEST]: 'old\n' } })
            const sandbox = sandboxFixture(fixture.base)
            const outcome = yield* runArchive({ ...fixture.input, tests }).pipe(Effect.provide(sandbox.layer))

            expect(outcome).toEqual({ _tag: 'invalid-candidate', path: OLD_TEST })
            expect(fixture.git('rev-parse', BRANCH)).toBe(fixture.base)
        }),
    )

    it.effect('leaves the branch on the build commit when the tests commit fails, so that a rerun works', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = fixture.candidate(ARCHIVED)
            const tests = testsFixture(fixture)
            const broken = Option.map(tests, (value) => ({
                ...value,
                files: value.files.map((file) => ({ ...file, blob: '1'.repeat(40) })),
            }))
            const failure = yield* runArchive({ ...fixture.input, tests: broken }).pipe(
                Effect.provide(sandboxFixture(fixture.base, candidate).layer),
                Effect.flip,
            )

            expect(failure).toMatchObject({ _tag: 'StageFailure', operation: 'write-tests-tree' })
            expect(fixture.git('rev-parse', BRANCH)).toBe(fixture.base)

            const outcome = yield* runArchive({ ...fixture.input, tests }).pipe(
                Effect.provide(sandboxFixture(fixture.base, candidate).layer),
            )
            expect(outcome).toMatchObject({ _tag: 'archived', tests: 2 })
        }),
    )

    it.effect('reports one publication for the archive and its tests', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = fixture.candidate(ARCHIVED)
            const tests = testsFixture(fixture)
            const events: RunEvent[] = []
            yield* runArchive({ ...fixture.input, tests }).pipe(
                Effect.provide(sandboxFixture(fixture.base, candidate).layer),
                Effect.provideService(EventReporter, (_source: EventSource, event: RunEvent) =>
                    Effect.sync(() => {
                        events.push(event)
                    }),
                ),
            )

            expect(events.filter((event) => event.type === 'published')).toEqual([
                { type: 'published', data: { branch: BRANCH, commit: fixture.git('rev-parse', BRANCH) } },
            ])
        }),
    )

    it.effect('reports a branch that moved while the archive ran as branch-conflict', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = fixture.candidate(ARCHIVED)
            const tests = testsFixture(fixture)
            const moved = fixture.git('rev-parse', 'tests')
            const sandbox = sandboxFixture(fixture.base, candidate, () =>
                Effect.sync(() => {
                    fixture.git('update-ref', `refs/heads/${BRANCH}`, moved)

                    return { exitCode: 0, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false }
                }),
            )
            const outcome = yield* runArchive({ ...fixture.input, tests }).pipe(Effect.provide(sandbox.layer))

            expect(outcome).toEqual({ _tag: 'branch-conflict' })
            expect(fixture.git('rev-parse', BRANCH)).toBe(moved)
        }),
    )

    it.effect('skips a test file with a non-ASCII name that is already present', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context, { [ACCENTED_TEST]: 'a\n' })
            const tests = testsFixture(fixture, { files: { [ACCENTED_TEST]: 'a\n' } })
            const outcome = yield* runArchive({ ...fixture.input, tests }).pipe(
                Effect.provide(sandboxFixture(fixture.base).layer),
            )

            expect(outcome).toEqual({ _tag: 'skipped' })
        }),
    )

    it.effect('refuses a test file with a non-ASCII name and other content', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context, { [ACCENTED_TEST]: 'other\n' })
            const tests = testsFixture(fixture, { files: { [ACCENTED_TEST]: 'a\n' } })
            const outcome = yield* runArchive({ ...fixture.input, tests }).pipe(
                Effect.provide(sandboxFixture(fixture.base).layer),
            )

            expect(outcome).toEqual({ _tag: 'invalid-candidate', path: ACCENTED_TEST })
        }),
    )

    it.effect.each([
        ['a non-ASCII name', ACCENTED_TEST, 'sha1'],
        ['SHA-256 object names', OLD_TEST, 'sha256'],
    ] as const)('removes a retired test file with %s', ([, path, format], context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context, { [path]: 'old\n' }, format)
            const tests = testsFixture(fixture, { files: {}, retired: { [path]: 'old\n' } })
            const outcome = yield* runArchive({ ...fixture.input, tests }).pipe(
                Effect.provide(sandboxFixture(fixture.base).layer),
            )

            expect(outcome).toMatchObject({ _tag: 'archived', tests: 0, removed: 1 })
            expect(fixture.git('ls-tree', '-r', '-z', '--name-only', BRANCH)).not.toContain(path)
        }),
    )
})
