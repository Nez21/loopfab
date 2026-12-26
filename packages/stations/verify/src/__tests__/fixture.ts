import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { CANDIDATE_REF } from '@loopfab/attempt'
import { Spec } from '@loopfab/contracts'
import type { SpecError, SpecScenario } from '@loopfab/contracts'
import { makeAgentFake, makeSpecFake } from '@loopfab/contracts/testing'
import { Sandbox } from '@loopfab/sandbox'
import type { Command } from '@loopfab/sandbox'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Effect, Layer, Option, Stream } from 'effect'
import type { TestContext } from 'vitest'

import type { VerifyInput } from '../model.ts'
import { scenarioToken } from '../plan.ts'

const IMAGE = `fixture@sha256:${'0'.repeat(64)}`

const SCENARIO: SpecScenario = {
    capability: 'cli/greet',
    requirement: 'Greet by name',
    scenario: 'Named greeting',
    operation: 'added',
    text: '- WHEN greet is run with Ada\n- THEN it prints hello Ada',
}

export const SCENARIOS: readonly SpecScenario[] = [SCENARIO]

export const TOKEN = scenarioToken(SCENARIO)

export const junitOf = (...cases: readonly { readonly name: string; readonly failure?: string }[]) =>
    `<testsuites><testsuite name="acceptance">${cases
        .map((test) =>
            test.failure === undefined
                ? `<testcase name="${test.name}"/>`
                : `<testcase name="${test.name}"><failure message="${test.failure}"/></testcase>`,
        )
        .join('')}</testsuite></testsuites>`

type RunLabel = 'base' | 'head' | 'regression'

const RUN_LABELS: Readonly<Record<string, RunLabel>> = {
    'verify-base': 'base',
    'verify-head': 'head',
    'verify-regression': 'regression',
}

interface TestReply {
    readonly exitCode: number
    readonly junit?: string
}

export function repositoryFixture(context: TestContext, format = 'sha1') {
    type Files = Readonly<Record<string, string | undefined>>
    const repository = mkdtempSync(join(tmpdir(), 'loopfab-verify-test-'))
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

    const base = apply({ 'src/app.js': 'old\n' })
    const head = apply({ 'src/app.js': 'new\n', 'specs/fixture/proposal.md': 'why\n' })

    const candidate = (start: string, changes: Files) => {
        git('reset', '--quiet', '--hard', start)
        const commit = apply(changes)
        const path = join(repository, '.git', 'candidate.bundle')
        git('update-ref', CANDIDATE_REF, commit)
        git('bundle', 'create', '--quiet', path, CANDIDATE_REF, `^${start}`)
        git('update-ref', '-d', CANDIDATE_REF)
        git('reset', '--quiet', '--hard', head)

        return { start, commit, bytes: readFileSync(path) }
    }

    const input: VerifyInput = {
        repository,
        base,
        head,
        id: 'fixture',
        message: 'loopfab verify: fixture',
        identity: { name: 'Loopfab', email: 'loopfab@example.test', timestamp: 1_800_000_000 },
        agentVm: { label: 'verify-agent', image: IMAGE },
        bindAgent: () => makeAgentFake(() => Effect.void),
        checkImage: IMAGE,
        acceptance: { command: 'run-acceptance', paths: ['tests/**'], timeoutMs: 1000, resources: {} },
        maxRepairs: 0,
        dependencies: Option.none(),
        conformance: Option.none(),
    }

    return { repository, base, head, git, apply, candidate, input }
}

export type Candidate = ReturnType<ReturnType<typeof repositoryFixture>['candidate']>

export interface SandboxOptions {
    readonly candidates?: () => Candidate | undefined
    readonly tests?: (label: RunLabel, command: Command) => TestReply
    readonly fetch?: () => { readonly exitCode: number; readonly stderr?: string }
    readonly conformance?: () => string | void
}

export const withConformance = (input: VerifyInput): VerifyInput => ({
    ...input,
    conformance: Option.some({ directory: 'specs/fixture', prompt: 'Compare the code with specs/fixture' }),
})

const CONFORMANCE_NAME = 'loopfab-conformance.json'

export const FETCH_COMMAND = 'pnpm fetch --frozen-lockfile'

export const withDependencies = (input: VerifyInput, root: string): VerifyInput => ({
    ...input,
    dependencies: Option.some({
        root,
        settings: {
            key: ['**'],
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

const JUNIT_NAME = 'loopfab-junit.xml'

export function sandboxFixture(options: SandboxOptions = {}) {
    const runs: { readonly label: string; readonly command: Command }[] = []
    const fake = makeSandboxFake({
        scripts: [
            {
                argv: ['git'],
                reply: (command) => {
                    const args = command.args ?? []
                    const candidate = options.candidates?.()

                    if (args.includes('write-tree')) {
                        return { stdout: candidate?.commit ?? '' }
                    }

                    if (args.includes('log')) {
                        return { stdout: candidate?.start ?? '' }
                    }

                    return candidate && args.includes('commit-tree') ? { stdout: candidate.commit } : {}
                },
            },
            { argv: ['true'], reply: {} },
            { argv: ['rm'], reply: {} },
            { argv: ['sh'], reply: {} },
            { argv: ['tar'], reply: {} },
            { argv: ['sh', '-c', FETCH_COMMAND], reply: () => options.fetch?.() ?? {} },
        ],
        files: { '/tmp/loopfab-dependencies.tar': '\0'.repeat(1024) },
    })
    const sandbox = Layer.succeed(Sandbox, {
        ...fake.service,
        create: (spec) =>
            fake.service.create(spec).pipe(
                Effect.map((vm) => {
                    const label = RUN_LABELS[spec.label]
                    const report = spec.label === 'verify-conformance' ? options.conformance?.() : undefined
                    let reply: TestReply | undefined

                    return {
                        ...vm,
                        exec: (command: Command) => {
                            if (label === undefined || command.cmd !== 'sh' || command.cwd !== '/work') {
                                return vm.exec(command)
                            }

                            runs.push({ label, command })
                            reply = options.tests?.(label, command) ?? { exitCode: 0 }

                            return Effect.succeed({
                                exitCode: reply.exitCode,
                                stdout: '',
                                stderr: '',
                                stdoutTruncated: false,
                                stderrTruncated: false,
                            })
                        },
                        listDirectory: (path: string) => {
                            if (path === '/tmp' && report !== undefined) {
                                return Effect.succeed([
                                    { name: CONFORMANCE_NAME, size: Buffer.byteLength(report), kind: 'file' as const },
                                ])
                            }

                            if (path === '/tmp' && reply?.junit !== undefined) {
                                return Effect.succeed([
                                    { name: JUNIT_NAME, size: Buffer.byteLength(reply.junit), kind: 'file' as const },
                                ])
                            }

                            const candidate = options.candidates?.()

                            return candidate && path === '/tmp/loopfab'
                                ? Effect.succeed([
                                      { name: 'candidate.bundle', size: candidate.bytes.length, kind: 'file' as const },
                                  ])
                                : vm.listDirectory(path)
                        },
                        readFile: (path: string) => {
                            if (report !== undefined && path === `/tmp/${CONFORMANCE_NAME}`) {
                                return Stream.make(new TextEncoder().encode(report))
                            }

                            if (path === `/tmp/${JUNIT_NAME}` && reply?.junit !== undefined) {
                                return Stream.make(new TextEncoder().encode(reply.junit))
                            }

                            const candidate = options.candidates?.()

                            return candidate && path === '/tmp/loopfab/candidate.bundle'
                                ? Stream.make(candidate.bytes)
                                : vm.readFile(path)
                        },
                    }
                }),
            ),
    })

    return { sandbox, runs, events: fake.events }
}

export const specLayer = (
    read: () => Effect.Effect<readonly SpecScenario[], SpecError> = () => Effect.succeed(SCENARIOS),
) =>
    Layer.effect(
        Spec,
        Effect.gen(function* () {
            const spec = yield* Spec

            return { ...spec, scenarios: (id: string) => ({ command: `list-scenarios ${id}`, read }) }
        }),
    ).pipe(Layer.provide(makeSpecFake()))

export const layers = (sandbox: Layer.Layer<Sandbox>, spec = specLayer()) => Layer.merge(sandbox, spec)
