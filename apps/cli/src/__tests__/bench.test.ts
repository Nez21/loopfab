import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'

import { NodeServices } from '@effect/platform-node'
import { describe, expect, it } from '@effect/vitest'
import { StageFailure } from '@loopfab/build'
import type { BuildInput, BuildOutcome } from '@loopfab/build'
import { reportEvent, withEventSource } from '@loopfab/contracts'
import type { TokenUsage } from '@loopfab/contracts'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import type { ScoreOutcome } from '@loopfab/score'
import type { ScriptInput, ScriptOutcome } from '@loopfab/script'
import type { SpecOutcome } from '@loopfab/spec'
import { ConfigProvider, Deferred, Effect, Exit, Fiber, Layer, Option } from 'effect'
import { Command } from 'effect/cli'
import { vi } from 'vitest'
import type { TestContext } from 'vitest'

import { makeCli } from '../command.ts'
import type { Build } from '../run.ts'
import type { Score } from '../score.ts'
import type { SpecStation } from '../spec.ts'
import type { Script } from '../workflow-run.ts'

import { IMAGE, repositoryFixture, write } from './fixture.ts'

const SUITE = '.loopfab/benchmarks/fixes/suite.yaml'
const TASK = '.loopfab/benchmarks/fixes/tasks/add-result.md'
const CHECK = 'node hidden/check.js'
const CONFIG = `version: 1
agent: { model: model-a, image: '${IMAGE}' }
build: { check: { command: 'true' } }
workflows:
  quick:
    start: build
    steps:
      build: { stage: build, on: { published: done } }
  asked:
    start: build
    steps:
      build: { stage: build, on: { published: approve } }
      approve: { gate: approval, on: { approved: done } }
`
const suiteText = (changes = '') =>
    `workflow: quick
configurations:
  current: {}
  other: { build: { agent: { model: model-b } } }
maxTokens: 1000
${changes}`
const SCORER = `---
labels: [{ value: minimal, score: 1 }, { value: scattered, score: 0.5 }]
passingScore: 0.9
---
Judge the scope.
`
const usageOf = (input: number): TokenUsage => ({ input, cachedInput: 40, output: 10, reasoningOutput: 0 })

const gitIn = (cwd: string, ...args: readonly string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

const fixture = (context: TestContext, files: Readonly<Record<string, string>> = {}, scorers = '') => {
    const { repository, git, base } = repositoryFixture(context)
    write(repository, 'hidden/check.js', 'later check\n')
    write(repository, 'result.txt', 'solved\n')
    git('add', 'hidden', 'result.txt')
    git('commit', '--quiet', '-m', 'solution')
    const solution = git('rev-parse', 'HEAD')
    const task = `---
base: ${base}
check: { command: '${CHECK}', files: { from: ${solution}, paths: [hidden/] } }
---
Add the result.
`
    const committed = Object.entries({
        '.loopfab/config.yaml': CONFIG,
        '.loopfab/scorers/scope.md': SCORER,
        '.loopfab/stages/build.md': 'Keep it small.\n',
        [SUITE]: suiteText(scorers),
        [TASK]: task,
        ...files,
    })

    for (const [path, contents] of committed) {
        write(repository, path, contents)
    }

    git('add', '.loopfab')
    git('commit', '--quiet', '-m', 'suite')

    return { repository, git, base, solution, task }
}

const turn = (usage?: TokenUsage) =>
    withEventSource(
        Effect.gen(function* () {
            yield* reportEvent({ type: 'turn.started', data: { prompt: 'Work on it.' } })
            yield* reportEvent({
                type: 'turn.ended',
                data: { outcome: 'succeeded', durationMs: 5, ...(usage !== undefined && { usage }) },
            })
        }),
        { turn: randomUUID() },
    )

const publish = (input: BuildInput, contents: string) => {
    const { repository, base, workItem } = input
    write(repository, 'result.txt', contents)
    write(repository, 'hidden/check.js', 'agent version\n')
    gitIn(repository, 'add', 'result.txt', 'hidden')
    const tree = gitIn(repository, 'write-tree')
    const commit = gitIn(repository, 'commit-tree', tree, '-p', base, '-m', 'build')
    gitIn(repository, 'reset', '--quiet', '--hard')

    return {
        _tag: 'published',
        id: workItem.id,
        base,
        branch: `loopfab/${workItem.id}`,
        commit,
        check: { _tag: 'exited', exitCode: 0, stdout: '', stderr: '' },
        checks: [],
        candidates: [],
        dependencyFiles: [],
    } as unknown as BuildOutcome
}

const exited = (exitCode: number): ScriptOutcome =>
    exitCode === 0
        ? { _tag: 'passed' }
        : ({
              _tag: 'failed',
              command: CHECK,
              check: { _tag: 'exited', exitCode, stdout: '', stderr: '' },
          } as unknown as ScriptOutcome)

const fileAt = (repository: string, commit: string, path: string) => {
    try {
        return gitIn(repository, 'show', `${commit}:${path}`)
    } catch {
        return
    }
}

interface Options {
    readonly spec?: SpecStation
    readonly build?: Build
    readonly script?: Script
    readonly score?: Score
    readonly environment?: Readonly<Record<string, string>>
}

const solve: Build = (input) => Effect.as(turn(usageOf(100)), publish(input, 'solved\n'))
const minimal: ScoreOutcome = { _tag: 'scored', label: 'minimal', reason: 'Small.' }

const unexpected = () => Effect.die('unexpected station')

const bench = (context: TestContext, repository: string, options: Options = {}) => {
    const checks: { readonly commit: string; readonly hidden: string | undefined }[] = []
    const builds: BuildInput[] = []
    const script = (input: ScriptInput) =>
        Effect.sync(() => {
            const hidden = fileAt(input.repository, input.commit, 'hidden/check.js')
            checks.push({ commit: input.commit, hidden })

            return exited(fileAt(input.repository, input.commit, 'result.txt') === 'solved' ? 0 : 1)
        })
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(repository)
    context.onTestFinished(() => cwd.mockRestore())

    const run = (...args: readonly string[]) =>
        Effect.gen(function* () {
            const lines: string[] = []
            const argv = ['bench', 'fixes', ...args]
            const exit = yield* Command.runWith(
                makeCli(
                    {
                        spec: options.spec ?? unexpected,
                        build: (input) => {
                            builds.push(input)

                            return (options.build ?? solve)(input)
                        },
                        review: unexpected,
                        verify: unexpected,
                        archive: unexpected,
                        script: options.script ?? script,
                        score: options.score ?? unexpected,
                        ask: Option.none(),
                    },
                    (_channel, text) => Effect.sync(() => void lines.push(text)),
                    argv,
                ),
                { version: '0.0.0', renderErrors: false },
            )(argv).pipe(
                Effect.as(0),
                Effect.catchTag('RunEnded', ({ code }) => Effect.succeed(code)),
                Effect.provide(
                    Layer.mergeAll(
                        NodeServices.layer,
                        makeSandboxFake().layer,
                        ConfigProvider.layer(
                            ConfigProvider.fromUnknown({
                                OPENAI_API_KEY: 'fake-key',
                                OPENAI_BASE_URL: 'https://api.example/v1',
                                ...options.environment,
                            }),
                        ),
                    ),
                ),
                Effect.exit,
            )

            return { code: Exit.isSuccess(exit) ? exit.value : exit, output: lines.join('') }
        })

    return { run, checks, builds }
}

interface Stored {
    readonly trial: string
    readonly configuration: string
    readonly solved: boolean
    readonly outcome: string
    readonly commit?: string
    readonly usage: { readonly turns: number; readonly input: number }
    readonly judging: { readonly turns: number; readonly input: number }
    readonly scores: readonly { readonly scorer: string; readonly score: number }[]
    readonly steps: readonly { readonly step: string; readonly turns: number; readonly usage?: { input: number } }[]
    readonly unfinished?: string
    readonly reason?: string
}

const entries = (repository: string): readonly Stored[] => {
    const text = fileAt(repository, 'refs/loopfab/benchmarks/fixes', 'results.jsonl')

    return text === undefined ? [] : text.split('\n').map((line) => JSON.parse(line) as Stored)
}

const stored = (repository: string) => entries(repository).filter(({ unfinished }) => unfinished === undefined)
const cutShort = (repository: string) => entries(repository).filter(({ unfinished }) => unfinished !== undefined)

const temporaryFolders = () => readdirSync(tmpdir()).filter((name) => name.startsWith('loopfab-bench-'))

describe('bench', { timeout: 60_000 }, () => {
    it.live('compares two configurations and runs only missing trials later', (context) =>
        Effect.gen(function* () {
            const { repository, git, base, solution } = fixture(context)
            const references = git('for-each-ref', 'refs/heads')
            const status = git('status', '--porcelain')
            const { run, builds, checks } = bench(context, repository, {
                build: (input) =>
                    Effect.as(
                        turn(usageOf(100)),
                        publish(input, input.repository === builds[0]?.repository ? 'solved\n' : 'wrong\n'),
                    ),
            })
            const first = yield* run()

            expect(first).toMatchObject({ code: 0 })
            expect(first.output).toContain('current        1/1     110     40      1.0    ')
            expect(first.output).toContain('other          0/1     110     40      1.0    ')
            expect(first.output).toContain('add-result  1/1      0/1')
            expect(first.output).toContain('110 tokens (40 cached), 110 of 1,000')
            expect(first.output).toContain('110 tokens (40 cached), 220 of 1,000')
            const results = stored(repository)

            expect(results.map(({ configuration, solved, outcome }) => [configuration, solved, outcome])).toEqual([
                ['current', true, 'solved'],
                ['other', false, 'the check failed with exit code 1'],
            ])
            expect(checks.map(({ hidden }) => hidden)).toEqual(Array.from({ length: 4 }, () => 'later check'))
            expect(checks[1]?.commit).toBe(solution)
            expect(git('rev-parse', `refs/loopfab/trials/${results[0]?.trial}`)).toBe(results[0]?.commit)
            expect(git('ls-tree', '--name-only', `refs/loopfab/transcripts/${results[0]?.trial}`)).toBe('0001.jsonl')
            expect(git('for-each-ref', 'refs/heads')).toBe(references)
            expect(git('status', '--porcelain')).toBe(status)
            expect(git('merge-base', base, results[0]?.commit ?? '')).toBe(base)

            const second = yield* run()

            expect(second.code).toBe(0)
            expect(builds).toHaveLength(2)
            expect(checks).toHaveLength(4)
        }),
    )

    it.live('hides suites, scorers and later commits from the agent', (context) =>
        Effect.gen(function* () {
            const { repository, base, solution } = fixture(context)
            const seen: unknown[] = []
            const { run } = bench(context, repository, {
                build: (input) =>
                    Effect.suspend(() => {
                        const { stdout, code } = (() => {
                            try {
                                return { stdout: gitIn(input.repository, 'cat-file', '-t', solution), code: 0 }
                            } catch {
                                return { stdout: '', code: 1 }
                            }
                        })()
                        seen.push({
                            files: gitIn(input.repository, 'ls-tree', '-r', '--name-only', input.base).split('\n'),
                            parent: gitIn(input.repository, 'rev-parse', `${input.base}^`),
                            solution: [stdout, code],
                            config: gitIn(input.repository, 'show', `${input.base}:.loopfab/config.yaml`),
                            id: input.workItem.id,
                        })

                        return solve(input)
                    }),
            })

            expect((yield* run()).code).toBe(0)
            expect(seen).toHaveLength(2)
            expect(seen[0]).toMatchObject({
                files: ['.loopfab/config.yaml', '.loopfab/stages/build.md', 'openspec/config.yaml', 'tracked.txt'],
                parent: base,
                solution: ['', 1],
                id: expect.stringMatching(/^trial-[0-9a-f]{8}$/),
            })
            expect(seen[1]).toMatchObject({ config: expect.stringContaining('model: model-b') })
        }),
    )

    it.live('judges with the plain config and counts judge tokens apart', (context) =>
        Effect.gen(function* () {
            const { repository } = fixture(context, {
                [SUITE]: suiteText('scorers: [scope]\n').replace(
                    'build: { agent',
                    'agent: { model: model-c }, build: { agent',
                ),
            })
            const configs: string[] = []
            const { run } = bench(context, repository, {
                score: (input) =>
                    Effect.gen(function* () {
                        configs.push(gitIn(input.repository, 'show', 'HEAD:.loopfab/config.yaml'))
                        yield* turn(usageOf(30))

                        return minimal
                    }),
            })
            const { code, output } = yield* run()

            expect(code).toBe(0)
            expect(output).toContain('current        1/1     1.00 (1)  110     ')
            expect(configs).toEqual([CONFIG.trimEnd(), CONFIG.trimEnd()])
            expect(stored(repository)[1]).toMatchObject({
                usage: { turns: 1, input: 100 },
                judging: { turns: 1, input: 30 },
                scores: [{ scorer: 'scope', score: 1 }],
            })
        }),
    )

    it.live('stores unpublished builds and pauses as unsolved without a check', (context) =>
        Effect.gen(function* () {
            const { repository } = fixture(context, { [SUITE]: suiteText().replace('quick', 'asked') })
            let built = 0
            const { run, checks } = bench(context, repository, {
                build: (input) =>
                    Effect.sync(() => {
                        built += 1

                        return built === 1
                            ? publish(input, 'solved\n')
                            : ({
                                  _tag: 'no-changes',
                                  id: input.workItem.id,
                                  base: input.base,
                                  checks: [],
                                  candidates: [],
                              } as unknown as BuildOutcome)
                    }),
            })

            expect((yield* run()).code).toBe(0)
            expect(stored(repository).map(({ solved, outcome }) => [solved, outcome])).toEqual([
                [false, 'approve: waits for approval'],
                [false, 'build: no-changes'],
            ])
            expect(checks).toHaveLength(2)
        }),
    )

    it.live('stores questions and dependency waits as unsolved', (context) =>
        Effect.gen(function* () {
            const waiting = `${CONFIG}  asks:
    start: spec
    steps:
      spec: { stage: spec, on: { published: build } }
      build: { stage: build, on: { published: done } }
dependencies:
  key: [result.txt]
  cache: [/opt/store]
  changes: approve
  fetch: { command: 'true', allow: ['registry.npmjs.org:443'] }
`
            const files = { '.loopfab/config.yaml': waiting }
            const asking = fixture(context, { ...files, [SUITE]: suiteText().replace('quick', 'asks') })
            const asked = bench(context, asking.repository, {
                spec: () =>
                    Effect.succeed({
                        _tag: 'questions',
                        questions: [{ question: 'Which one?', options: ['a', 'b'] }],
                        planning: undefined,
                    } as unknown as SpecOutcome),
            })

            expect((yield* asked.run()).code).toBe(0)
            expect(stored(asking.repository).map(({ solved, outcome }) => [solved, outcome])).toEqual([
                [false, 'spec: questions'],
                [false, 'spec: questions'],
            ])

            const changing = fixture(context, files)
            const changed = bench(context, changing.repository, {
                build: (input) =>
                    Effect.sync(
                        () =>
                            ({
                                ...publish(input, 'solved\n'),
                                dependencyFiles: ['result.txt'],
                            }) as unknown as BuildOutcome,
                    ),
            })

            expect((yield* changed.run()).code).toBe(0)
            expect(stored(changing.repository).map(({ solved, outcome }) => [solved, outcome])).toEqual([
                [false, 'build: waits for approval'],
                [false, 'build: waits for approval'],
            ])
        }),
    )

    it.live('stops before the next turn at the token limit and continues later', (context) =>
        Effect.gen(function* () {
            const { repository } = fixture(context)
            const folders = temporaryFolders()
            let finished = 0
            const { run } = bench(context, repository, {
                build: (input) =>
                    Effect.gen(function* () {
                        yield* turn(usageOf(100))
                        yield* turn(usageOf(100))
                        finished += 1

                        return publish(input, 'solved\n')
                    }),
            })
            const limited = yield* run('--max-tokens', '300')

            expect(limited.code).toBe(3)
            expect(limited.output).toContain('the token limit is reached: 330 of 300')
            expect(limited.output).toContain('missing: 1 trial of other')
            expect(limited.output).toContain('run the same command to continue')
            expect(finished).toBe(1)
            expect(stored(repository)).toHaveLength(1)
            expect(temporaryFolders()).toEqual(folders)

            const [left] = cutShort(repository)

            expect(left).toMatchObject({ configuration: 'other', unfinished: 'limit', usage: { turns: 1, input: 100 } })
            expect(left?.steps).toMatchObject([{ step: 'build', turns: 1, usage: { input: 100 } }])
            expect(limited.output).toContain('unfinished, not counted:')
            expect(limited.output).toContain(`${left?.trial}  add-result  other  110 tokens`)
            expect(fileAt(repository, `refs/loopfab/transcripts/${left?.trial}`, '0001.jsonl')).toContain('Work on it.')
            const rest = yield* run()

            expect(rest.code).toBe(0)
            expect(rest.output).toContain('other          1/1     220 ')
            expect(rest.output).toContain(`${left?.trial}  add-result  other  110 tokens`)
            expect(stored(repository)).toHaveLength(2)
        }),
    )

    it.live('lets parallel turns finish and starts no other at the limit', (context) =>
        Effect.gen(function* () {
            const { repository } = fixture(context)
            let ended = 0
            const reviewer = Effect.andThen(
                turn(usageOf(100)),
                Effect.sync(() => {
                    ended += 1
                }),
            )
            const { run, builds } = bench(context, repository, {
                build: (input) =>
                    Effect.gen(function* () {
                        yield* Effect.all([reviewer, reviewer], { concurrency: 2 })
                        yield* reviewer

                        return publish(input, 'solved\n')
                    }),
            })

            const limited = yield* run('--max-tokens', '150')

            expect(limited.code).toBe(3)
            expect(limited.output).toContain('raise maxTokens of the suite or pass --max-tokens')
            expect(limited.output).toContain('no results')
            expect(ended).toBe(2)
            expect(builds).toHaveLength(1)
            expect(stored(repository)).toHaveLength(0)
            expect(cutShort(repository)[0]?.steps).toMatchObject([{ step: 'build', turns: 2, usage: { input: 200 } }])

            const again = yield* run('--max-tokens', '220')

            expect(again.code).toBe(2)
            expect(again.output).toContain('add-result with current was cut short after 220 tokens')
            expect(again.output).toContain('a limit of 220 is too low')
            expect(builds).toHaveLength(1)
            expect((yield* run('--plan', '--max-tokens', '220')).output).toContain('warning: add-result with current')
            expect((yield* run('--plan')).output).not.toContain('warning')
            expect((yield* run()).code).toBe(0)
        }),
    )

    it.live('starts no later trial that needs more than is left', (context) =>
        Effect.gen(function* () {
            const { repository, git, task } = fixture(context)
            const { run, builds } = bench(context, repository, {
                build: (input) =>
                    Effect.as(Effect.andThen(turn(usageOf(100)), turn(usageOf(100))), publish(input, 'solved\n')),
            })

            const change = (path: string, contents: string) => {
                write(repository, path, contents)
                git('commit', '--quiet', '-am', 'change')
            }

            expect((yield* run('--max-tokens', '300')).code).toBe(3)
            expect(cutShort(repository)).toMatchObject([{ configuration: 'other', usage: { input: 100 } }])

            change(TASK, `${task}\nAnd more.\n`)

            expect((yield* run('--report')).output).not.toContain('unfinished')

            change(TASK, task)
            change(SUITE, suiteText().replace('current: {}', 'current: {}\n  third: { build: { maxRepairs: 1 } }'))
            const stopped = yield* run('--max-tokens', '300')

            expect(stopped.code).toBe(3)
            expect(stopped.output).toContain('add-result with other was cut short after 110 tokens')
            expect(stopped.output).toContain('more than the 80 left; run the same command to continue')
            expect(builds).toHaveLength(3)
        }),
    )

    it.live('keeps a trial unfinished that reaches the limit in a judge', (context) =>
        Effect.gen(function* () {
            const { repository } = fixture(context, {}, 'scorers: [scope]\n')
            const { run } = bench(context, repository, {
                score: () => Effect.as(Effect.andThen(turn(usageOf(100)), turn(usageOf(1))), minimal),
            })
            const { code } = yield* run('--max-tokens', '200')
            const [left] = cutShort(repository)

            expect(code).toBe(3)
            expect(stored(repository)).toHaveLength(0)
            expect(left).toMatchObject({ unfinished: 'limit', usage: { input: 100 }, judging: { input: 100 } })
            expect(left?.steps.map(({ step }) => step)).toEqual(['build', 'scope'])
            expect(fileAt(repository, `refs/loopfab/trials/${left?.trial}`, 'result.txt')).toBe('solved')
        }),
    )

    it.live('stops when a finished turn reports no usage', (context) =>
        Effect.gen(function* () {
            const { repository } = fixture(context)
            const { run } = bench(context, repository, {
                build: (input) => Effect.as(turn(), publish(input, 'solved\n')),
            })
            const { code, output } = yield* run()

            expect(code).toBe(3)
            expect(output).toContain('no token usage')
            expect(output).toContain('tokens ?, 0 of 1,000')
            expect(stored(repository)).toHaveLength(1)
            expect(stored(repository)[0]?.steps[0]).not.toHaveProperty('usage')
        }),
    )

    it.live('stops on quota without storing the trial', (context) =>
        Effect.gen(function* () {
            const { repository } = fixture(context)
            const { run, builds } = bench(context, repository, {
                build: (input) =>
                    Effect.as(turn(usageOf(990)), {
                        _tag: 'quota',
                        id: input.workItem.id,
                        base: input.base,
                        checks: [],
                        candidates: [],
                    } as unknown as BuildOutcome),
            })
            const { code, output } = yield* run()

            expect(code).toBe(3)
            expect(output).toContain('quota reached')
            expect(builds).toHaveLength(1)
            expect(stored(repository)).toHaveLength(0)
            expect(cutShort(repository)).toMatchObject([{ unfinished: 'quota', usage: { turns: 1 } }])
            expect((yield* run()).code).toBe(3)
            expect(builds).toHaveLength(2)
        }),
    )

    it.live('goes on after a trial that a machine failure ended', (context) =>
        Effect.gen(function* () {
            const { repository } = fixture(context)
            let calls = 0
            const { run } = bench(context, repository, {
                build: (input) =>
                    Effect.suspend(() => {
                        calls += 1

                        return calls === 1
                            ? Effect.fail(new StageFailure({ phase: 'scratch', operation: 'create-vm' }))
                            : solve(input)
                    }),
            })
            const { code, output } = yield* run()

            expect(code).toBe(1)
            expect(output).toContain('failed: failed during scratch (create-vm)')
            expect(entries(repository).map(({ configuration }) => configuration)).toEqual(['other'])
        }),
    )

    it.live('keeps the turns of a trial that a machine failure ended', (context) =>
        Effect.gen(function* () {
            const { repository } = fixture(context)
            const failure = new StageFailure({ phase: 'scratch', operation: 'create-vm' })
            const { run } = bench(context, repository, {
                build: () => Effect.andThen(turn(usageOf(100)), Effect.fail(failure)),
            })

            expect((yield* run()).code).toBe(1)
            expect(cutShort(repository)).toMatchObject([
                { configuration: 'current', unfinished: 'failure', reason: 'failed during scratch (create-vm)' },
                { configuration: 'other', unfinished: 'failure' },
            ])
        }),
    )

    it.live('removes its temporary folders when it is interrupted', (context) =>
        Effect.gen(function* () {
            const { repository } = fixture(context)
            const folders = temporaryFolders()
            const started = yield* Deferred.make<void>()
            const { run } = bench(context, repository, {
                build: () =>
                    turn(usageOf(100)).pipe(
                        Effect.andThen(Deferred.done(started, Exit.void)),
                        Effect.andThen(Effect.never),
                    ),
            })
            const fiber = yield* Effect.forkChild(run())
            yield* Deferred.await(started)

            expect(temporaryFolders().length).toBeGreaterThan(folders.length)
            yield* Fiber.interrupt(fiber)
            expect(temporaryFolders()).toEqual(folders)
            expect(entries(repository)).toHaveLength(0)
        }),
    )

    it.live.each([
        [
            'already passes at the base',
            () => Effect.succeed(exited(0)),
            'at the base, before any work, the check already passes',
        ],
        ['fails at the solution', () => Effect.succeed(exited(1)), 'which should solve the task, the check failed'],
        [
            'times out at the base',
            () =>
                Effect.succeed({
                    _tag: 'failed',
                    command: CHECK,
                    check: { _tag: 'timed-out', stdout: '', stderr: '' },
                } as unknown as ScriptOutcome),
            'the check timed out; it must run and fail there',
        ],
    ] as const)('refuses a check that %s', ([, script, message], context) =>
        Effect.gen(function* () {
            const { repository } = fixture(context)
            const { run, builds } = bench(context, repository, { script })
            const { code, output } = yield* run()

            expect(code).toBe(2)
            expect(output).toContain(message)
            expect(builds).toHaveLength(0)
        }),
    )

    it.live('plans, reports and needs new trials after a change', (context) =>
        Effect.gen(function* () {
            const { repository, git, task } = fixture(context, {}, 'scorers: [scope]\n')
            const { run, builds } = bench(context, repository, { score: () => Effect.succeed(minimal) })
            const plan = yield* run('--plan')

            expect(plan.code).toBe(0)
            expect(plan.output).toContain('2 missing trials, limit 1,000 tokens')
            expect((yield* run('--report')).output).toContain('no results')
            expect(builds).toHaveLength(0)
            expect((yield* run()).code).toBe(0)
            expect((yield* run('--plan')).output).toContain('0 missing trials')
            const json = yield* run('--report', '--json')

            expect(json.output.trim().split('\n')).toHaveLength(2)

            const changes: readonly (readonly [string, string, number])[] = [
                [SUITE, `${suiteText('scorers: [scope]\ntrials: 2\n')}`, 2],
                [
                    SUITE,
                    suiteText('scorers: [scope]\n').replace(
                        'current: {}',
                        'current: {}\n  third: { build: { maxRepairs: 1 } }',
                    ),
                    1,
                ],
                [TASK, `${task}\nAnd more.\n`, 3],
            ]

            for (const [path, contents, missing] of changes) {
                write(repository, path, contents)
                git('add', '.loopfab')
                git('commit', '--quiet', '-m', 'change')

                expect((yield* run('--plan')).output).toContain(`${missing} missing trial`)
            }

            write(repository, TASK, task)
            write(repository, '.loopfab/scorers/scope.md', `${SCORER}Again.\n`)
            git('add', '.loopfab')
            git('commit', '--quiet', '-m', 'scorer')

            expect((yield* run('--plan')).output).toContain('3 missing trials')
        }),
    )

    it.live.each<readonly [string, Readonly<Record<string, string>>, string]>([
        ['an unknown key', { [SUITE]: suiteText('trails: 2\n') }, `${SUITE}: `],
        [
            'an unknown workflow',
            { [SUITE]: suiteText().replace('quick', 'quack') },
            'configuration current: unknown workflow quack',
        ],
        ['an unknown scorer', { [SUITE]: suiteText('scorers: [depth]\n') }, 'no scorer named depth'],
        ['too many trials', { [SUITE]: suiteText('trials: 21\n') }, 'trials'],
        ['no limit', { [SUITE]: suiteText().replace('maxTokens: 1000\n', '') }, 'maxTokens'],
        ['a bad configuration name', { [SUITE]: suiteText().replace('other:', 'Other:') }, 'configuration name Other'],
        [
            'a bad configuration',
            { [SUITE]: suiteText().replace('model: model-b', 'modle: b') },
            `${SUITE}: configuration other: `,
        ],
        ['a stray file', { '.loopfab/benchmarks/fixes/notes.txt': 'x' }, 'notes.txt'],
        [
            'a missing base',
            { [TASK]: `---\nbase: ${'a'.repeat(40)}\ncheck: { command: x }\n---\nDo it.\n` },
            `commit ${'a'.repeat(40)} is missing`,
        ],
        ['a short base', { [TASK]: '---\nbase: abc\ncheck: { command: x }\n---\nDo it.\n' }, `${TASK}: base`],
    ])('refuses %s before any VM', ([, files, message], context) =>
        Effect.gen(function* () {
            const { repository } = fixture(context, files)
            const { run, checks } = bench(context, repository)
            const { code, output } = yield* run()

            expect(code).toBe(2)
            expect(output).toContain(message)
            expect(checks).toHaveLength(0)
        }),
    )

    it.live('refuses a blank issue, unmatched files and a missing suite', (context) =>
        Effect.gen(function* () {
            const { repository, git, task } = fixture(context)
            const { run } = bench(context, repository)

            for (const [contents, message] of [
                [task.replace('Add the result.', ''), 'the issue is blank'],
                [task.replace('[hidden/]', '[absent/]'), 'matches no file'],
            ] as const) {
                write(repository, TASK, contents)
                git('commit', '--quiet', '-am', 'change')

                expect((yield* run('--plan')).output).toContain(message)
            }

            git('rm', '--quiet', '-r', '.loopfab/benchmarks')
            git('commit', '--quiet', '-m', 'remove')

            expect(yield* run()).toMatchObject({ code: 2, output: expect.stringContaining(SUITE) })
        }),
    )

    it.live('refuses variables and flags that do not fit', (context) =>
        Effect.gen(function* () {
            const { repository } = fixture(context)
            const { run } = bench(context, repository, { environment: { LOOPFAB_MODEL: 'model-z' } })

            expect(yield* run()).toMatchObject({ code: 2, output: expect.stringContaining('unset LOOPFAB_MODEL') })
            expect((yield* run('--report')).code).toBe(0)
            expect((yield* run('--json')).code).toBe(2)
            expect((yield* run('--plan', '--report')).code).toBe(2)
        }),
    )
})
