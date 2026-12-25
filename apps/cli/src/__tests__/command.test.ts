import { execFileSync, spawnSync } from 'node:child_process'
import { join } from 'node:path'

import { NodeServices } from '@effect/platform-node'
import { describe, expect, it } from '@effect/vitest'
import type { BuildInput } from '@loopfab/build'
import { runBuild } from '@loopfab/build'
import { Quota, RunState } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { runSpec } from '@loopfab/spec'
import type { SpecInput } from '@loopfab/spec'
import { makeGitRunState } from '@loopfab/state-gitref'
import { ConfigProvider, Console, Effect, Layer, Option } from 'effect'
import { Command } from 'effect/cli'
import { vi } from 'vitest'

import { makeCli } from '../command.ts'
import { runIssue } from '../run.ts'
import { specIssue } from '../spec.ts'

import { IMAGE, repositoryFixture, write } from './fixture.ts'

const MAIN = join(import.meta.dirname, '..', 'main.ts')
const quotaAgent = () => makeAgentFake(() => Effect.fail(new Quota()))
const {
    FORCE_COLOR: _forceColor,
    OPENAI_API_KEY: _key,
    OPENAI_BASE_URL: _baseUrl,
    LOOPFAB_MODEL: _model,
    LOOPFAB_AGENT_IMAGE: _image,
    LOOPFAB_DNS: _dns,
    LOOPFAB_DNS_ALLOW_PRIVATE: _dnsAllowPrivate,
    ...childEnv
} = process.env

describe('loopfab status', () => {
    it('prints each line once without extra arguments', (context) => {
        const { repository } = repositoryFixture(context)

        expect(execFileSync('node', [MAIN, 'status'], { cwd: repository, encoding: 'utf8' })).toBe('no runs recorded\n')
    })

    it.effect(
        'filters recorded stage listings and run details through the command',
        (context) =>
            Effect.gen(function* () {
                const { repository, request, git } = repositoryFixture(context)
                yield* runIssue(request, (input) => runBuild({ ...input, bindAgent: quotaAgent }))
                const { check: _check, maxRepairs: _maxRepairs, ...specRequest } = request
                yield* specIssue(
                    {
                        ...specRequest,
                        checkTimeoutSeconds: Option.some(1),
                        maxRepairs: Option.some(0),
                        maxQuestionRounds: Option.some(1),
                        answers: Option.none(),
                    },
                    (input) => runSpec({ ...input, bindAgent: quotaAgent }),
                )
                git('add', 'issues')
                git('commit', '-m', 'issue')
                write(repository, 'issues/other.md', 'Another.\n')
                yield* runIssue({ ...request, issue: 'issues/other.md' }, (input) =>
                    runBuild({ ...input, bindAgent: quotaAgent }),
                )

                const run = (args: string[]) =>
                    spawnSync('node', [MAIN, 'status', ...args], { cwd: repository, encoding: 'utf8', env: childEnv })
                const empty = run(['--stage', 'review'])
                expect(empty.status).toBe(0)
                expect(empty.stdout).toBe('no review runs recorded\n')

                const buildReference = 'refs/loopfab/runs/build/fix-widget'
                const childReference = 'refs/loopfab/runs/fix-build-1/fix-widget'
                const specReference = 'refs/loopfab/runs/spec/fix-widget'
                git('update-ref', 'refs/loopfab/runs/build-feedback-1/fix-widget', buildReference)
                git('update-ref', 'refs/loopfab/runs/build-feedback-1/feedback-only', buildReference)
                git('update-ref', childReference, buildReference)

                for (const [stage, id, file, progress] of [
                    ['review', 'fix-widget', 'progress.json', { version: 1, base: 'base', head: 'head', groups: [] }],
                    [
                        'verify',
                        'fix-widget',
                        'progress.json',
                        { version: 1, base: 'base', head: 'head', planDigest: 'd', plan: [], repairs: 0, rounds: [] },
                    ],
                    [
                        'workflow',
                        'fix-widget',
                        'workflow.json',
                        {
                            version: 1,
                            workflow: 'fix',
                            base: 'base',
                            issue: 'issue',
                            steps: [{ step: 'build', stage: 'build', namespace: 'fix-build-1', outcome: 'quota' }],
                        },
                    ],
                    [
                        'workflow',
                        'workflow-only',
                        'workflow.json',
                        { version: 1, workflow: 'fix', base: 'base', issue: 'issue', steps: [] },
                    ],
                ] as const) {
                    yield* Effect.gen(function* () {
                        const state = yield* RunState
                        const files = new Map([[file, new TextEncoder().encode(JSON.stringify(progress))]])
                        yield* state.save(id, { status: 'running', checkpoint: Option.none(), files }, Option.none())
                    }).pipe(Effect.provide(makeGitRunState(repository, stage)))
                }

                const listing = [
                    'spec\tfix-widget\tpaused\tquota',
                    'build\tfix-widget\tpaused\tquota',
                    'build\tother\tpaused\tquota',
                    'review\tfix-widget\trunning\tin progress',
                    'verify\tfix-widget\trunning\tin progress',
                    'workflow\tfix-widget\trunning\tat build',
                    'workflow\tworkflow-only\trunning\tstarting',
                ]
                const all = run([])
                expect(all.status).toBe(0)
                expect(all.stdout).toBe(listing.join('\n') + '\n')

                const full = run(['fix-widget'])
                expect(full.status).toBe(0)
                expect(full.stdout.endsWith(`history: git log ${childReference}\n`)).toBe(true)
                const sections = full.stdout.slice(0, -1).split('\n\n')
                expect(sections.map((section) => section.replace(/^run: fix-widget\n/, '').split('\n', 1)[0])).toEqual([
                    'stage: spec',
                    'stage: build',
                    'feedback build 1:',
                    'stage: review',
                    'stage: verify',
                    'stage: workflow',
                    'step build (fix-build-1):',
                ])
                expect(sections[1]).toContain(`status: paused\n`)
                expect(sections[1]).toContain(`history: git log ${buildReference}`)
                expect(sections[5]).toContain('workflow: fix\n')
                expect(sections[5]).toContain(`step 1: build (build) quota; history: git log ${childReference}`)

                for (const stage of ['spec', 'build', 'review', 'verify', 'workflow']) {
                    const result = run(['--stage', stage])
                    const matching = listing.filter((line) => line.startsWith(`${stage}\t`))
                    expect(result.status).toBe(0)
                    expect(result.stdout).toBe(
                        (matching.length === 0 ? `no ${stage} runs recorded` : matching.join('\n')) + '\n',
                    )

                    const section = sections.find((lines) => lines.startsWith(`run: fix-widget\nstage: ${stage}\n`))
                    expect(section).toBeDefined()
                    const selected = run(['fix-widget', '--stage', stage])
                    expect.soft(selected).toMatchObject({
                        status: 0,
                        stdout: section + '\n',
                        stderr: '',
                    })

                    if (stage !== 'workflow') {
                        expect
                            .soft(selected.stdout)
                            .toContain(`\nhistory: git log refs/loopfab/runs/${stage}/fix-widget\n`)
                    }
                }

                expect.soft(run(['other', '--stage', 'review'])).toMatchObject({
                    status: 1,
                    stdout: '',
                    stderr: 'no review run recorded for other\n',
                })
                expect.soft(run(['workflow-only', '--stage', 'review'])).toMatchObject({
                    status: 1,
                    stdout: '',
                    stderr: 'no review run recorded for workflow-only\n',
                })
                expect.soft(run(['missing', '--stage', 'build'])).toMatchObject({
                    status: 1,
                    stdout: '',
                    stderr: 'no run recorded for missing\n',
                })
                expect.soft(run(['feedback-only', '--stage', 'build'])).toMatchObject({
                    status: 1,
                    stdout: '',
                    stderr: 'no build run recorded for feedback-only\n',
                })

                const specCommit = git('rev-parse', specReference).trim()
                git('update-ref', specReference, 'HEAD')
                expect.soft(run(['fix-widget', '--stage', 'build'])).toMatchObject({
                    status: 0,
                    stdout: sections[1] + '\n',
                    stderr: '',
                })

                git('update-ref', '-d', buildReference)
                expect.soft(run(['fix-widget', '--stage', 'build'])).toMatchObject({
                    status: 2,
                    stdout: '',
                    stderr: 'refused: cannot read runs: unexpected run tree\n',
                })

                git('update-ref', specReference, specCommit)
                git('update-ref', buildReference, 'HEAD')
                expect.soft(run(['fix-widget', '--stage', 'build'])).toMatchObject({
                    status: 2,
                    stdout: '',
                    stderr: 'refused: cannot read runs: unexpected run tree\n',
                })
            }).pipe(
                Effect.provide(
                    makeSandboxFake({
                        scripts: [
                            { argv: ['git'], reply: {} },
                            { argv: ['rm'], reply: {} },
                        ],
                    }).layer,
                ),
            ),
        30_000,
    )
})

describe('invalid arguments', () => {
    it('refuses an invalid status stage and names the accepted stages', () => {
        const result = spawnSync('node', [MAIN, 'status', '--stage', 'archive'], { encoding: 'utf8', env: childEnv })

        expect(result.status).toBe(2)

        for (const stage of ['spec', 'build', 'review', 'verify', 'workflow']) {
            expect(result.stderr).toContain(stage)
        }
    })

    it('keeps stdout free of help text with --json', () => {
        const result = spawnSync('node', [MAIN, 'build', '--json', '--bogus'], { encoding: 'utf8', env: childEnv })

        expect(result.status).toBe(1)
        expect(result.stdout).toBe('')
        expect(result.stderr).toContain('USAGE')
        expect(result.stderr).toContain('Unrecognized flag: --bogus')
    })

    it('prints help on stdout without --json', () => {
        const result = spawnSync('node', [MAIN, 'build', '--bogus'], { encoding: 'utf8', env: childEnv })

        expect(result.stdout).toContain('USAGE')
        expect(result.stderr).toContain('Unrecognized flag: --bogus')
    })
})

describe('loopfab review', () => {
    it('refuses to review without an API key before any VM starts', (context) => {
        const { repository } = repositoryFixture(context)
        const result = spawnSync('node', [MAIN, 'review', 'fix-widget'], {
            cwd: repository,
            encoding: 'utf8',
            env: childEnv,
        })

        expect(result.status).toBe(2)
        expect(result.stderr).toBe('refused: set OPENAI_API_KEY to the API key\n')
    })

    it('exits 2 when nothing was built', (context) => {
        const { repository } = repositoryFixture(context)
        const result = spawnSync('node', [MAIN, 'review', 'fix-widget', '--preview'], {
            cwd: repository,
            encoding: 'utf8',
            env: childEnv,
        })

        expect(result.status).toBe(2)
        expect(result.stderr).toBe('refused: no build run recorded for fix-widget\n')
    })
})

describe('loopfab verify', () => {
    it('takes the work item as its only argument', (context) => {
        const { repository } = repositoryFixture(context)
        const result = spawnSync('node', [MAIN, 'verify', 'fix-widget', '--acceptance', 'node --test'], {
            cwd: repository,
            encoding: 'utf8',
            env: childEnv,
        })

        expect(result.status).toBe(2)
        expect(result.stderr).toBe('refused: set OPENAI_API_KEY to the API key\n')
    })
})

describe('loopfab build --feedback', () => {
    it.for([
        { $name: 'blank', text: ' \n', reason: 'is empty' },
        { $name: 'too large', text: 'x'.repeat(64 * 1024 + 1), reason: 'is larger than 65536 bytes' },
    ])('refuses $$name feedback before any VM starts', ({ text, reason }, context) => {
        const { repository } = repositoryFixture(context)
        write(repository, 'feedback.txt', text)
        const result = spawnSync('node', [MAIN, 'build', 'issues/fix-widget.md', '--feedback', 'feedback.txt'], {
            cwd: repository,
            encoding: 'utf8',
        })

        expect(result.status).toBe(2)
        expect(result.stderr).toBe(`refused: feedback file feedback.txt ${reason}\n`)
    })
})

describe('loopfab spec', () => {
    it.effect('accepts a bare review switch, retains it on resume, and rejects old values', (context) =>
        Effect.gen(function* () {
            const { repository, request, git } = repositoryFixture(context)
            const cwd = vi.spyOn(process, 'cwd').mockReturnValue(repository)
            context.onTestFinished(() => cwd.mockRestore())
            const inputs: SpecInput[] = []
            let agentCalls = 0
            const output: string[] = []
            const cli = (argv: string[]) =>
                Command.runWith(
                    makeCli(
                        {
                            build: () => Effect.die('not a build'),
                            archive: () => Effect.die('not an archive'),
                            script: () => Effect.die('unexpected script'),
                            score: () => Effect.die('unexpected score'),
                            verify: () => Effect.die('not a verify'),
                            review: () => Effect.die('not a review'),
                            spec: (input) => {
                                inputs.push(input)

                                if (inputs.length === 1) {
                                    return Effect.succeed({
                                        _tag: 'no-changes',
                                        id: input.workItem.id,
                                        base: input.base,
                                        checks: [],
                                        reviews: [],
                                        finalReview: false,
                                        reviewCandidate: undefined,
                                        reviewStages: [],
                                    })
                                }

                                if (inputs.length === 4) {
                                    return Effect.succeed({
                                        _tag: 'questions',
                                        id: input.workItem.id,
                                        base: input.base,
                                        checks: [],
                                        reviews: [],
                                        finalReview: true,
                                        reviewCandidate: undefined,
                                        reviewStages: [],
                                        questions: [{ question: 'Do you agree?' }],
                                    })
                                }

                                return runSpec({
                                    ...input,
                                    bindAgent: () =>
                                        makeAgentFake(() => {
                                            agentCalls++

                                            return Effect.fail(new Quota())
                                        }),
                                })
                            },
                            ask: Option.none(),
                        },
                        undefined,
                        argv,
                    ),
                    { version: '0.0.0', renderErrors: false },
                )(argv)
            const args = ['spec', request.issue, '--model', 'fixture', '--agent-image', IMAGE]
            const testConsole: Console.Console = Object.assign(Object.create(console), {
                log: (line: string) => {
                    output.push(line)
                },
                error: (line: string) => {
                    output.push(line)
                },
            })
            const services = Layer.mergeAll(
                NodeServices.layer,
                makeSandboxFake({
                    scripts: [
                        { argv: ['git'], reply: {} },
                        { argv: ['rm'], reply: {} },
                    ],
                }).layer,
                ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENAI_API_KEY: 'fixture' })),
            )
            const run = (argv: string[]) =>
                cli(argv).pipe(
                    Effect.provide(services),
                    Effect.provideService(Console.Console, testConsole),
                    Effect.flip,
                )

            expect(yield* run(args)).toMatchObject({ _tag: 'RunEnded', code: 4 })
            expect(inputs[0]).not.toHaveProperty('finalReview')

            const command = `'loopfab' 'spec' 'issues/fix-widget.md' '--model' '[redacted]' '--agent-image' '${IMAGE}'`
            expect(yield* run([...args, '--review'])).toMatchObject({ _tag: 'RunEnded', code: 3 })
            expect(inputs[1]?.finalReview).toBe(true)
            expect(output).toEqual(expect.arrayContaining(['paused: rerun `' + command + " '--review'` to continue"]))

            output.length = 0
            expect(yield* run(args)).toMatchObject({ _tag: 'RunEnded', code: 3 })
            expect(inputs[2]).not.toHaveProperty('finalReview')
            expect(output).toEqual(expect.arrayContaining(['paused: rerun `' + command + " '--review'` to continue"]))

            output.length = 0
            const reference = 'refs/loopfab/runs/spec/fix-widget'
            const revision = git('rev-parse', reference)

            for (const obsolete of ['full', 'default']) {
                expect(yield* run([...args, '--review', obsolete])).toMatchObject({
                    _tag: 'ShowHelp',
                    errors: [{ _tag: 'UnexpectedArgument', arguments: [obsolete] }],
                })
            }

            expect(inputs).toHaveLength(3)
            expect(agentCalls).toBe(2)
            expect(git('rev-parse', reference)).toBe(revision)

            expect(yield* run(args)).toMatchObject({ _tag: 'RunEnded', code: 5 })
            expect(inputs[3]).not.toHaveProperty('finalReview')
            expect(output).toEqual(
                expect.arrayContaining([
                    'answer: write the answers to a file and run `' + command + " '--review' '--answers' '<file>'`",
                ]),
            )
        }),
    )
})

const NO_STATION = {
    spec: () => Effect.die('not a spec'),
    archive: () => Effect.die('not an archive'),
    script: () => Effect.die('unexpected script'),
    score: () => Effect.die('unexpected score'),
    verify: () => Effect.die('not a verify'),
    review: () => Effect.die('not a review'),
    ask: Option.none(),
}

const SILENT: Console.Console = Object.assign(Object.create(console), {
    log: () => {},
    error: () => {},
})

const buildWith = (variables: Record<string, string>, flags: readonly string[]) =>
    Effect.gen(function* () {
        const inputs: BuildInput[] = []
        const argv = [
            'build',
            'issues/fix-widget.md',
            '--model',
            'fixture',
            '--agent-image',
            IMAGE,
            '--check',
            'true',
            ...flags,
        ]
        const errors: string[] = []
        const cli = Command.runWith(
            makeCli(
                {
                    ...NO_STATION,
                    build: (input) => {
                        inputs.push(input)

                        return Effect.die('stop after capture')
                    },
                },
                (_channel, text) =>
                    Effect.sync(() => {
                        errors.push(text)
                    }),
                argv,
            ),
            { version: '0.0.0', renderErrors: false },
        )
        const services = Layer.mergeAll(
            NodeServices.layer,
            makeSandboxFake({ scripts: [] }).layer,
            ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENAI_API_KEY: 'fixture', ...variables })),
        )
        const exit = yield* cli(argv).pipe(
            Effect.provide(services),
            Effect.provideService(Console.Console, SILENT),
            Effect.exit,
        )

        return { exit, input: inputs[0], errors }
    })

describe('guest DNS from the environment', () => {
    it.effect('uses LOOPFAB_DNS and LOOPFAB_DNS_ALLOW_PRIVATE when the flags are absent', (context) =>
        Effect.gen(function* () {
            const { repository } = repositoryFixture(context)
            const cwd = vi.spyOn(process, 'cwd').mockReturnValue(repository)
            context.onTestFinished(() => cwd.mockRestore())

            const { input } = yield* buildWith(
                { LOOPFAB_DNS: '100.100.100.100', LOOPFAB_DNS_ALLOW_PRIVATE: 'true' },
                [],
            )

            expect(input?.agentVm.dns).toEqual({ nameservers: ['100.100.100.100'], rebindProtection: false })
        }),
    )

    it.effect('prefers the flag over LOOPFAB_DNS', (context) =>
        Effect.gen(function* () {
            const { repository } = repositoryFixture(context)
            const cwd = vi.spyOn(process, 'cwd').mockReturnValue(repository)
            context.onTestFinished(() => cwd.mockRestore())

            const { input } = yield* buildWith({ LOOPFAB_DNS: '100.100.100.100' }, ['--dns', '10.0.0.53'])

            expect(input?.agentVm.dns).toEqual({ nameservers: ['10.0.0.53'], rebindProtection: true })
        }),
    )

    it.effect('refuses a name in LOOPFAB_DNS before any VM starts', (context) =>
        Effect.gen(function* () {
            const { repository } = repositoryFixture(context)
            const cwd = vi.spyOn(process, 'cwd').mockReturnValue(repository)
            context.onTestFinished(() => cwd.mockRestore())

            const { input, errors } = yield* buildWith({ LOOPFAB_DNS: 'dns.example' }, [])

            expect(input).toBeUndefined()
            expect(errors.join('')).toContain('LOOPFAB_DNS) must be an IP address')
        }),
    )
})
