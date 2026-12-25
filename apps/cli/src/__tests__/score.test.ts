import { randomUUID } from 'node:crypto'

import { NodeServices } from '@effect/platform-node'
import { describe, expect, it } from '@effect/vitest'
import { StageFailure, issueDigest, runBuild } from '@loopfab/build'
import {
    Quota,
    RunState,
    Scores,
    ScoresError,
    Telemetry,
    Transcripts,
    reportEvent,
    withEventSource,
} from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import type { ScoreInput, ScoreOutcome } from '@loopfab/score'
import { makeGitRunState, makeGitScores, makeGitTelemetry, makeGitTranscripts } from '@loopfab/state-gitref'
import { ConfigProvider, Effect, Exit, Layer, Option } from 'effect'
import { Command } from 'effect/cli'
import { vi } from 'vitest'
import type { TestContext } from 'vitest'

import { makeCli } from '../command.ts'
import { runIssue } from '../run.ts'
import type { Score } from '../score.ts'
import { ScoreStore, decodeScore } from '../scores.ts'
import type { ScoreEntry } from '../scores.ts'
import { showStats } from '../stats.ts'
import { decodeEntry, encodeEntry } from '../telemetry.ts'
import { WORKFLOW_NAMESPACE } from '../workflow-run.ts'

import { IMAGE, repositoryFixture, write } from './fixture.ts'

const ID = 'fix-widget'
const ISSUE = 'Fix the widget.\n'
const CONFIG = `version: 1\nagent: { model: model-a, image: '${IMAGE}' }\n`

const scorer = (target = 'change') =>
    `---\ntarget: ${target}\nlabels: [{ value: minimal, score: 1, description: On topic }, { value: scattered, score: 0 }]\npassingScore: 0.5\n---\nJudge the scope.\n`

const MINIMAL: ScoreOutcome = { _tag: 'scored', label: 'minimal', reason: 'Only the widget changed.' }

interface Turn {
    readonly stage: string
    readonly step?: string
    readonly prompt: string
    readonly base?: string
    readonly workflow?: string
}

interface Options {
    readonly files?: Readonly<Record<string, string>>
    readonly hasSpec?: boolean
    readonly turns?: readonly Turn[]
    readonly steps?: (commits: { readonly build: string; readonly archive: string }) => readonly unknown[]
}

const scoringFixture = (context: TestContext, options: Options = {}) =>
    Effect.gen(function* () {
        const { repository, git, base } = repositoryFixture(context)
        git('switch', '--quiet', '-c', `loopfab/${ID}`)
        write(repository, 'widget.txt', 'fixed\n')

        if (options.hasSpec ?? true) {
            write(repository, `openspec/changes/${ID}/proposal.md`, 'Fix it\n')
        }

        git('add', '--all', '--', ':!issues')
        git('commit', '--quiet', '-m', 'build')
        const build = git('rev-parse', 'HEAD')
        git('commit', '--quiet', '--allow-empty', '-m', 'archive')
        const archive = git('rev-parse', 'HEAD')
        git('switch', '--quiet', 'main')

        const files = options.files ?? { '.loopfab/scorers/scope.md': scorer() }

        const committed = Object.entries({ '.loopfab/config.yaml': CONFIG, ...files })

        for (const [path, contents] of committed) {
            write(repository, path, contents)
        }

        git('add', '.loopfab')
        git('commit', '--quiet', '-m', 'scorers')

        const steps = options.steps?.({ build, archive }) ?? [
            { step: 'build', stage: 'build', outcome: 'published', commit: build },
            { step: 'archive', stage: 'archive', outcome: 'archived', commit: archive },
        ]
        const record = { version: 1, workflow: 'feature', base, issue: issueDigest(ISSUE), steps, end: 'done' }
        yield* RunState.pipe(
            Effect.flatMap((state) =>
                state.save(
                    ID,
                    {
                        status: 'finished',
                        checkpoint: Option.none(),
                        files: new Map([['workflow.json', new TextEncoder().encode(JSON.stringify(record))]]),
                    },
                    Option.none(),
                ),
            ),
            Effect.provide(makeGitRunState(repository, WORKFLOW_NAMESPACE)),
        )

        const { turns = [] } = options

        for (const turn of turns) {
            const header = {
                command: 'run',
                workflow: 'feature',
                base,
                startedAt: '2026-12-25T10:00:00.000Z',
                durationMs: 1,
                outcome: 'succeeded',
                ...turn,
            }
            yield* Transcripts.pipe(
                Effect.flatMap((transcripts) => transcripts.add(ID, JSON.stringify(header))),
                Effect.provide(makeGitTranscripts(repository)),
            )
        }

        return { repository, git, base, build }
    })

const judge = (...replies: readonly (ScoreOutcome | StageFailure)[]) => {
    const inputs: ScoreInput[] = []
    const score: Score = (input) =>
        Effect.suspend(() => {
            const reply = replies[inputs.length] ?? replies.at(-1) ?? MINIMAL
            inputs.push(input)

            return reply instanceof StageFailure ? Effect.fail(reply) : Effect.succeed(reply)
        })

    return { inputs, score }
}

const reportingJudge: Score = () =>
    withEventSource(
        Effect.gen(function* () {
            yield* reportEvent({ type: 'turn.started', data: {} })
            yield* reportEvent({ type: 'turn.ended', data: { outcome: 'succeeded', durationMs: 5 } })

            return MINIMAL
        }),
        { turn: randomUUID() },
    )

const unexpected = () => Effect.die('unexpected station')

const run = (context: TestContext, repository: string, score: Score, ...args: readonly string[]) =>
    Effect.gen(function* () {
        const cwd = vi.spyOn(process, 'cwd').mockReturnValue(repository)
        context.onTestFinished(() => cwd.mockRestore())
        const lines: string[] = []
        const argv = ['score', ID, ...args]
        const exit = yield* Command.runWith(
            makeCli(
                {
                    spec: unexpected,
                    build: unexpected,
                    review: unexpected,
                    verify: unexpected,
                    archive: unexpected,
                    script: unexpected,
                    score,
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
                    ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENAI_API_KEY: 'fake-key' })),
                ),
            ),
            Effect.exit,
        )

        return { code: Exit.isSuccess(exit) ? exit.value : exit, output: lines.join('') }
    })

const storedScores = (repository: string) =>
    Scores.pipe(
        Effect.flatMap((scores) => scores.read(ID)),
        Effect.map((lines) =>
            Option.getOrElse(lines, () => []).map((line): ScoreEntry => Option.getOrThrow(decodeScore(line))),
        ),
        Effect.provide(makeGitScores(repository)),
    )

const recordTelemetry = (repository: string) =>
    Telemetry.pipe(
        Effect.flatMap((telemetry) =>
            telemetry.append(
                ID,
                encodeEntry({
                    command: 'run',
                    startedAt: '2026-12-25T10:00:00.000Z',
                    durationMs: 1,
                    exitCode: 0,
                    outcome: 'done',
                    turns: [],
                    checks: [],
                }),
            ),
        ),
        Effect.provide(makeGitTelemetry(repository)),
    )

const two = { '.loopfab/scorers/scope.md': scorer(), '.loopfab/scorers/tests.md': scorer() }

describe('loopfab score', () => {
    it.effect('scores the last build commit of an archived run and stores the result', (context) =>
        Effect.gen(function* () {
            const { repository, git, base, build } = yield* scoringFixture(context)
            const before = git('for-each-ref', 'refs/heads', 'refs/loopfab/runs')
            const { inputs, score } = judge()
            const { code, output } = yield* run(context, repository, score)

            expect(code).toBe(0)
            expect(output).toContain('scope: minimal (score 1, passing)\n  Only the widget changed.')
            expect(inputs).toMatchObject([
                { base, head: build, rubric: 'Judge the scope.\n', specDirectory: `openspec/changes/${ID}` },
            ])
            expect(inputs[0]?.labels).toEqual([{ value: 'minimal', description: 'On topic' }, { value: 'scattered' }])
            expect(inputs[0]).not.toHaveProperty('turns')
            expect(yield* storedScores(repository)).toEqual([
                {
                    scoredAt: expect.any(String),
                    scorer: 'scope',
                    target: 'change',
                    version: git('rev-parse', 'HEAD:.loopfab/scorers/scope.md'),
                    model: 'model-a',
                    base,
                    commit: build,
                    label: 'minimal',
                    score: 1,
                    passingScore: 0.5,
                    reason: 'Only the widget changed.',
                },
            ])
            expect(git('for-each-ref', 'refs/heads', 'refs/loopfab/runs')).toBe(before)
        }),
    )

    it.effect('exits 0 on a label that does not pass', (context) =>
        Effect.gen(function* () {
            const { repository } = yield* scoringFixture(context)
            const { score } = judge({ _tag: 'scored', label: 'scattered', reason: 'Off topic.' })
            const { code, output } = yield* run(context, repository, score)

            expect(code).toBe(0)
            expect(output).toContain('scope: scattered (score 0, not passing)')
        }),
    )

    it.effect.each([
        ['an invalid report', { _tag: 'not-scored', reason: 'report' } as const, 'the judge wrote no valid report'],
        [
            'a station failure',
            new StageFailure({ phase: 'check', operation: 'create-report-vm', detail: 'no KVM' }),
            'failed during check (create-report-vm): no KVM',
        ],
    ] as const)('goes on after %s and exits 1', ([, reply, message], context) =>
        Effect.gen(function* () {
            const { repository } = yield* scoringFixture(context, { files: two })
            const { code, output } = yield* run(context, repository, judge(reply, MINIMAL).score)

            expect(code).toBe(1)
            expect(output).toContain(`scope: not scored: ${message}`)
            expect((yield* storedScores(repository)).map((entry) => entry.scorer)).toEqual(['tests'])
        }),
    )

    it.effect('keeps the finished scores and stops on quota', (context) =>
        Effect.gen(function* () {
            const { repository } = yield* scoringFixture(context, {
                files: { ...two, '.loopfab/scorers/zeal.md': scorer() },
            })
            const { inputs, score } = judge(MINIMAL, { _tag: 'quota' })
            const { code, output } = yield* run(context, repository, score)

            expect(code).toBe(3)
            expect(inputs).toHaveLength(2)
            expect(output).toContain('--scorer tests --scorer zeal')
            expect((yield* storedScores(repository)).map((entry) => entry.scorer)).toEqual(['scope'])
        }),
    )

    it.effect('prints a result that cannot be stored and exits 1', (context) =>
        Effect.gen(function* () {
            const { repository } = yield* scoringFixture(context)
            const failing = Layer.succeed(Scores, {
                append: (id) => Effect.fail(new ScoresError({ operation: 'append', id, detail: 'ref is locked' })),
                read: () => Effect.succeed(Option.none()),
            })
            const { code, output } = yield* run(context, repository, judge().score).pipe(
                Effect.provideService(ScoreStore, () => failing),
            )

            expect(code).toBe(1)
            expect(output).toContain('scope: minimal (score 1, passing)')
            expect(output).toContain('not stored: ref is locked')
        }),
    )

    it.effect('prints only events on stdout with --json', (context) =>
        Effect.gen(function* () {
            const { repository } = yield* scoringFixture(context)
            const { code, output } = yield* run(context, repository, judge().score, '--json')

            expect(code).toBe(0)
            expect(output).toContain('"type":"command.ended"')
            expect(output).toContain('"outcome":"scored"')
        }),
    )

    it.effect('runs only the chosen scorers', (context) =>
        Effect.gen(function* () {
            const { repository } = yield* scoringFixture(context, { files: two })
            const { code } = yield* run(context, repository, judge().score, '--scorer', 'tests')

            expect(code).toBe(0)
            expect((yield* storedScores(repository)).map((entry) => entry.scorer)).toEqual(['tests'])
        }),
    )

    it.effect.each([
        ['an unknown scorer', { files: two }, ['--scorer', 'scop'], 'no scorer named scop; use scope, tests'],
        ['a repository without scorers', { files: {} }, [], '.loopfab/scorers/'],
        [
            'an invalid scorer that was not chosen',
            { files: { ...two, '.loopfab/scorers/tests.md': 'Judge.\n' } },
            ['--scorer', 'scope'],
            '.loopfab/scorers/tests.md: needs YAML frontmatter',
        ],
        ['a run without a build', { steps: () => [{ step: 'spec', stage: 'spec' }] }, [], 'has not published a build'],
        [
            'a missing commit',
            { steps: () => [{ step: 'build', stage: 'build', commit: 'c'.repeat(40) }] },
            [],
            `commit ${'c'.repeat(40)} of the run is missing`,
        ],
        ['a run that says nothing of what was asked', { hasSpec: false }, [], 'pass the issue file with --issue'],
    ] satisfies readonly (readonly [string, Options, readonly string[], string])[])(
        'refuses %s before judging',
        ([, options, args, message], context) =>
            Effect.gen(function* () {
                const { repository } = yield* scoringFixture(context, options)
                const { inputs, score } = judge()
                const { code, output } = yield* run(context, repository, score, ...args)

                expect(code).toBe(2)
                expect(output).toContain(message)
                expect(inputs).toEqual([])
            }),
    )

    it.effect('refuses a work item that never ran', (context) =>
        Effect.gen(function* () {
            const { repository } = repositoryFixture(context)
            const { code, output } = yield* run(context, repository, judge().score)

            expect(code).toBe(2)
            expect(output).toContain(`no build run recorded for ${ID}`)
        }),
    )

    it.effect('scores a standalone build', (context) =>
        Effect.gen(function* () {
            const { repository, git, request, base } = repositoryFixture(context)
            yield* runIssue(request, (input) =>
                runBuild({ ...input, bindAgent: () => makeAgentFake(() => Effect.fail(new Quota())) }),
            ).pipe(
                Effect.provide(
                    makeSandboxFake({ scripts: ['git', 'rm'].map((name) => ({ argv: [name], reply: {} })) }).layer,
                ),
            )
            git('switch', '--quiet', '-c', `loopfab/build/${ID}`)
            write(repository, 'widget.txt', 'fixed\n')
            git('add', 'widget.txt')
            git('commit', '--quiet', '-m', 'build')
            const head = git('rev-parse', 'HEAD')
            git('switch', '--quiet', 'main')
            write(repository, '.loopfab/config.yaml', CONFIG)
            write(repository, '.loopfab/scorers/scope.md', scorer())
            git('add', '.loopfab')
            git('commit', '--quiet', '-m', 'scorers')
            const { inputs, score } = judge()
            const { code } = yield* run(context, repository, score, '--issue', 'issues/fix-widget.md')

            expect(code).toBe(0)
            expect(inputs).toMatchObject([{ base, head }])
        }),
    )

    it.effect('takes the issue file of a run without a spec, and refuses an edited one', (context) =>
        Effect.gen(function* () {
            const { repository } = yield* scoringFixture(context, { hasSpec: false })
            const { inputs, score } = judge()

            expect((yield* run(context, repository, score, '--issue', 'issues/fix-widget.md')).code).toBe(0)
            expect(inputs).toMatchObject([{ issue: ISSUE }])

            write(repository, 'issues/fix-widget.md', 'Fix another widget.\n')
            const edited = yield* run(context, repository, score, '--issue', 'issues/fix-widget.md')

            expect(edited.code).toBe(2)
            expect(edited.output).toContain('the issue changed')
            expect(inputs).toHaveLength(1)
        }),
    )

    it.effect('gives a stage judge the turns of every step of this run only', (context) =>
        Effect.gen(function* () {
            const { repository } = yield* scoringFixture(context, {
                hasSpec: false,
                files: { '.loopfab/scorers/scope.md': scorer(), '.loopfab/scorers/tests.md': scorer('build') },
                turns: [
                    { stage: 'build', step: 'build', prompt: 'older base', base: 'd'.repeat(40) },
                    { stage: 'build', step: 'build', prompt: 'other workflow', workflow: 'fix' },
                    { stage: 'build', step: 'build', prompt: 'Build this issue' },
                    { stage: 'review', step: 'review', prompt: 'Review it' },
                    { stage: 'build', step: 'repair', prompt: 'Repair it' },
                ],
            })
            const { inputs, score } = judge()

            expect((yield* run(context, repository, score)).code).toBe(0)
            expect(inputs.map((input) => input.firstPrompt)).toEqual(['Build this issue', 'Build this issue'])
            expect(inputs[0]).not.toHaveProperty('turns')
            expect(inputs[1]?.turns?.stage).toBe('build')
            expect(inputs[1]?.turns?.transcripts.map((text) => JSON.parse(text).prompt)).toEqual([
                'Build this issue',
                'Repair it',
            ])
        }),
    )

    it.effect('does not start a judge for a stage without transcripts', (context) =>
        Effect.gen(function* () {
            const { repository } = yield* scoringFixture(context, {
                files: { '.loopfab/scorers/tests.md': scorer('build') },
            })
            const { inputs, score } = judge()
            const { code, output } = yield* run(context, repository, score)

            expect(code).toBe(1)
            expect(output).toContain(`tests: not scored: run ${ID} has no build transcripts`)
            expect(inputs).toEqual([])
        }),
    )

    it.effect('records one telemetry entry with a turn for each scorer', (context) =>
        Effect.gen(function* () {
            const { repository, base } = yield* scoringFixture(context, { files: two })
            yield* run(context, repository, reportingJudge)
            const log = yield* Telemetry.pipe(
                Effect.flatMap((telemetry) => telemetry.read(ID)),
                Effect.provide(makeGitTelemetry(repository)),
            )
            const entries = Option.getOrElse(log, () => []).map((line) => Option.getOrThrow(decodeEntry(line)))

            expect(entries).toMatchObject([
                {
                    command: 'score',
                    base,
                    exitCode: 0,
                    turns: [
                        { stage: 'score', step: 'scope', model: 'model-a' },
                        { stage: 'score', step: 'tests', model: 'model-a' },
                    ],
                },
            ])
        }),
    )

    it.effect('configures the judge without stage instructions or skills', (context) =>
        Effect.gen(function* () {
            const { repository } = yield* scoringFixture(context, {
                files: {
                    '.loopfab/scorers/scope.md': scorer(),
                    '.loopfab/config.yaml': `${CONFIG}score:\n  agent: { model: model-b, cpus: 3 }\n`,
                    '.loopfab/skills/errors/SKILL.md': '---\nname: errors\ndescription: Codes\n---\n',
                    '.loopfab/stages/verify.md': 'Be strict.\n',
                },
            })
            const { inputs, score } = judge()
            yield* run(context, repository, score)
            yield* run(context, repository, score, '--model', 'model-c')

            expect(inputs[0]?.agentVm).toMatchObject({ image: IMAGE, cpus: 3 })
            expect(inputs[0]).not.toHaveProperty('agentMounts')
            expect((yield* storedScores(repository)).map(({ model }) => model)).toEqual(['model-b', 'model-c'])
        }),
    )
})

const entry = (overrides: Partial<ScoreEntry> = {}): string =>
    JSON.stringify({
        scoredAt: '2026-12-25T10:00:00.000Z',
        scorer: 'scope',
        target: 'change',
        version: 'a'.repeat(40),
        model: 'model-a',
        base: 'b'.repeat(40),
        commit: 'c'.repeat(40),
        label: 'minimal',
        score: 1,
        passingScore: 0.6,
        reason: 'Fine.',
        ...overrides,
    })

const stats = (context: TestContext, entries: readonly string[], isJson = false) =>
    Effect.gen(function* () {
        const { repository } = repositoryFixture(context)
        yield* Effect.gen(function* () {
            const { append } = yield* Scores
            yield* Effect.forEach(entries, (line) => append(ID, line))
        }).pipe(Effect.provide(makeGitScores(repository)))
        yield* recordTelemetry(repository)

        return yield* showStats(repository, Option.some(ID), isJson)
    })

describe('scores in loopfab stats', () => {
    it.effect('sums the scores of one version, model and commit', (context) =>
        Effect.gen(function* () {
            const partial = entry({ label: 'partial', score: 0.5 })
            const { lines } = yield* stats(context, [entry(), entry(), partial])

            expect(lines.slice(lines.indexOf('scores'))).toEqual([
                'scores',
                `  scope\tversion ${'a'.repeat(12)}\tmodel model-a\tcommit ${'c'.repeat(12)}\t3 scores\tmean 0.83\t2 passed\tlatest partial`,
            ])
        }),
    )

    it.effect('keeps rubric versions apart in the order they were stored', (context) =>
        Effect.gen(function* () {
            const { lines, warnings } = yield* stats(context, [entry({ version: 'f'.repeat(40) }), entry(), '{}'])

            expect(lines.slice(lines.indexOf('scores') + 1).map((line) => line.split('\t', 2)[1])).toEqual([
                `version ${'f'.repeat(12)}`,
                `version ${'a'.repeat(12)}`,
            ])
            expect(warnings).toEqual([`warning: skipped 1 unreadable scores of ${ID}`])
        }),
    )

    it.effect('has no section without scores, and none in --json', (context) =>
        Effect.gen(function* () {
            expect((yield* stats(context, [])).lines).not.toContain('scores')
            expect((yield* stats(context, [entry()], true)).lines).toHaveLength(1)
        }),
    )
})
