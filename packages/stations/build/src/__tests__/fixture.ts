import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { CANDIDATE_REF } from '@loopfab/attempt'
import { makeAgentFake, makeRunStateFake } from '@loopfab/contracts/testing'
import { Sandbox } from '@loopfab/sandbox'
import type { Command, CommandTimeout, ExecResult } from '@loopfab/sandbox'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Effect, Layer, Option, Stream } from 'effect'
import type { TestContext } from 'vitest'

import type { BuildInput } from '../index.ts'

const IMAGE = `fixture@sha256:${'0'.repeat(64)}`

export interface GitFixture {
    readonly repository: string
    readonly base: string
    readonly input: BuildInput
    readonly git: (...args: string[]) => string
    readonly bundle: (reference?: string, commit?: string) => { readonly commit: string; readonly bytes: Buffer }
}

export function fixture(context: TestContext, files: Readonly<Record<string, string>> = {}): GitFixture {
    const repository = mkdtempSync(join(tmpdir(), 'loopfab-build-test-'))
    context.onTestFinished(() => rmSync(repository, { force: true, recursive: true }))

    const git = (...args: string[]) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim()
    git('init', '--initial-branch=main', '--template=')
    git('config', 'user.name', 'Fixture')
    git('config', 'user.email', 'fixture@example.test')
    git('config', 'commit.gpgSign', 'false')
    writeFileSync(join(repository, 'base.txt'), 'committed base\n')

    for (const [path, contents] of Object.entries(files)) {
        mkdirSync(dirname(join(repository, path)), { recursive: true })
        writeFileSync(join(repository, path), contents)
    }

    git('add', '.')
    git('commit', '-m', 'base')
    const base = git('rev-parse', 'HEAD')
    const input: BuildInput = {
        repository,
        base,
        workItem: { id: 'fixture', body: 'Build the fixture' },
        message: 'Host publication',
        identity: { name: 'Loopfab', email: 'loopfab@example.test', timestamp: 1_800_000_000 },
        agentVm: { label: 'build-agent', image: IMAGE },
        bindAgent: () => makeAgentFake(() => Effect.void),
        checkImage: IMAGE,
        check: { command: 'node --test', timeoutMs: 1000, resources: {} },
        maxRepairs: 0,
        fixed: Option.none(),
        revision: false,
        paths: { protected: [], dependencyKey: [] },
        dependencies: Option.none(),
    }

    const bundle = (reference = CANDIDATE_REF, commit = git('rev-parse', 'HEAD')) => {
        const path = join(repository, '.git', 'fixture.bundle')
        git('update-ref', reference, commit)
        git('bundle', 'create', path, reference, `^${base}`)
        git('update-ref', '-d', reference)
        git('reset', '--hard', base)

        return { commit, bytes: readFileSync(path) }
    }

    return { repository, base, input, git, bundle }
}

interface Candidate {
    readonly commit: string
    readonly bytes: Buffer
}

export const FETCH_COMMAND = 'pnpm fetch --frozen-lockfile'
const FETCH_BUNDLE = '/tmp/loopfab-dependencies.tar'
const EMPTY_RESULT = { exitCode: 0, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false }

export const withDependencies = (input: BuildInput, root: string): BuildInput => ({
    ...input,
    dependencies: Option.some({
        root,
        settings: {
            key: ['pnpm-lock.yaml'],
            cache: ['/opt/pnpm-store'],
            fetch: {
                command: FETCH_COMMAND,
                allow: [{ host: 'registry.npmjs.org', port: 443 }],
                timeoutMs: 60_000,
                resources: {},
            },
        },
    }),
})

export function sandboxFixture(
    base: string,
    candidates?: Candidate | (() => Candidate),
    check?: (command: Command) => Effect.Effect<ExecResult, CommandTimeout>,
    fetch?: (command: Command) => Effect.Effect<Partial<ExecResult>, CommandTimeout>,
) {
    const current = () => (typeof candidates === 'function' ? candidates() : candidates)
    const fake = makeSandboxFake({
        scripts: [
            {
                argv: ['git'],
                reply: (command) => {
                    const args = command.args ?? []
                    const candidate = current()

                    if (args.includes('write-tree')) {
                        return { stdout: candidate?.commit ?? base }
                    }

                    if (args.includes('log')) {
                        return { stdout: base }
                    }

                    if (candidate && args.includes('commit-tree')) {
                        return { stdout: candidate.commit }
                    }

                    return {}
                },
            },
            { argv: ['true'], reply: {} },
            { argv: ['rm'], reply: {} },
            { argv: ['sh'], reply: {} },
            { argv: ['tar'], reply: {} },
        ],
        // An empty tar archive: the fetch VM's bundle when the fetch adds nothing.
        files: { [FETCH_BUNDLE]: '\0'.repeat(1024) },
    })
    const sandbox = Layer.succeed(Sandbox, {
        ...fake.service,
        create: (spec) =>
            fake.service.create(spec).pipe(
                Effect.map((vm) => ({
                    ...vm,
                    exec: (command) => {
                        if (check && spec.label === 'build-check' && command.cmd === 'sh') {
                            return check(command)
                        }

                        if (fetch && spec.label === 'dependencies' && command.args?.[1] === FETCH_COMMAND) {
                            return fetch(command).pipe(Effect.map((reply) => ({ ...EMPTY_RESULT, ...reply })))
                        }

                        return vm.exec(command)
                    },
                    listDirectory: (path) => {
                        const candidate = current()

                        return candidate && path === '/tmp/loopfab'
                            ? Effect.succeed([{ name: 'candidate.bundle', size: candidate.bytes.length, kind: 'file' }])
                            : vm.listDirectory(path)
                    },
                    readFile: (path) => {
                        const candidate = current()

                        return candidate && path === '/tmp/loopfab/candidate.bundle'
                            ? Stream.make(candidate.bytes)
                            : vm.readFile(path)
                    },
                })),
            ),
    })

    return { layer: Layer.merge(sandbox, makeRunStateFake()), sandbox, events: fake.events }
}
