import { readFileSync } from 'node:fs'

import { NodeServices } from '@effect/platform-node'
import { describe, expect, it } from '@effect/vitest'
import { StageFailure, runBuild } from '@loopfab/build'
import { Quota } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { ReviewRefused, runReview } from '@loopfab/review'
import type { Finding, ReviewInput, ReviewOutcome } from '@loopfab/review'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { ConfigProvider, Effect, Layer, Option, Redacted } from 'effect'
import { Command } from 'effect/cli'
import { vi } from 'vitest'
import type { TestContext } from 'vitest'

import { makeCli } from '../command.ts'
import type { ReviewRequest } from '../request.ts'
import { previewReview, reviewExitCode, reviewOutputLines, reviewStatusLines, reviewWork } from '../review.ts'
import type { Review } from '../review.ts'
import type { Build } from '../run.ts'
import { runIssue } from '../run.ts'
import { showStatus } from '../status.ts'

import { IMAGE, repositoryFixture, write } from './fixture.ts'

const sandbox = makeSandboxFake({
    scripts: [
        { argv: ['git'], reply: {} },
        { argv: ['rm'], reply: {} },
    ],
}).layer

const quota: Build = (input) => runBuild({ ...input, bindAgent: () => makeAgentFake(() => Effect.fail(new Quota())) })

const BRANCH = 'loopfab/build/fix-widget'

const example = (path: string) => readFileSync(new URL(`../../../../examples/full/${path}`, import.meta.url), 'utf8')

const recordedFixture = (context: TestContext, baseFiles: Readonly<Record<string, string>> = {}) =>
    Effect.gen(function* () {
        const fixture = repositoryFixture(context)
        const { git, repository } = fixture

        for (const [path, contents] of Object.entries(baseFiles)) {
            write(repository, path, contents)
        }

        git('add', '--all', '--', ':!issues')
        git('commit', '--quiet', '--allow-empty', '-m', 'base files')
        const base = git('rev-parse', 'HEAD')
        yield* runIssue(fixture.request, quota)

        const publish = (files: Readonly<Record<string, string>>) => {
            git('switch', '--quiet', '-c', BRANCH)

            for (const [path, contents] of Object.entries(files)) {
                write(repository, path, contents)
            }

            git('add', '--all', '--', ':!issues')
            git('commit', '--quiet', '-m', 'build')
            const head = git('rev-parse', 'HEAD')
            git('switch', '--quiet', '-')

            return head
        }

        return { ...fixture, base, publish }
    })

describe('loopfab review --preview', () => {
    it.effect('applies the review settings and rule of the full example', (context) =>
        Effect.gen(function* () {
            const { repository, publish } = yield* recordedFixture(context, {
                '.loopfab/config.yaml': example('.loopfab/config.yaml'),
                '.loopfab/review/rules/errors.md': example('.loopfab/review/rules/errors.md'),
            })
            publish({
                'src/app.ts': 'one\n',
                'src/__tests__/app.test.ts': 'test\n',
                'dist/app.js': 'built\n',
                'package-lock.json': '{}\n',
            })

            const lines = yield* previewReview(repository, 'fix-widget')

            expect(lines).toContain('  review src/app.ts: 1 changed line(s), rules: errors')
            expect(lines).toContain('  review src/__tests__/app.test.ts: 1 changed line(s), rules: none')
            expect(lines).toContain('  review package-lock.json: 1 changed line(s), rules: none')
            expect(lines).toContain('  skip   dist/app.js: excluded')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('prints the plan of the recorded base against the build branch', (context) =>
        Effect.gen(function* () {
            const { repository, base, publish } = yield* recordedFixture(context, {
                '.loopfab/config.yaml': "version: 1\nreview:\n  exclude: ['src/generated/**']\n",
                '.loopfab/review/rules/errors.md':
                    "---\npaths: ['src/**']\ntags: [security, tests]\n---\nErrors carry context.\n",
            })
            const head = publish({
                'src/app.ts': 'one\ntwo\n',
                'src/generated/api.ts': 'api\n',
                '.env': 'TOKEN=x\n',
            })

            const lines = yield* previewReview(repository, 'fix-widget')

            expect(lines).toEqual([
                'review: fix-widget',
                `base: ${base}`,
                `head: ${head}`,
                'rules: errors [security, tests]',
                'files: 1 reviewed, 2 skipped',
                '  skip   .env: secret',
                '  review src/app.ts: 2 changed line(s), rules: errors',
                '  skip   src/generated/api.ts: excluded',
                'effort: solo, 2 changed line(s), 1 file(s), 1 area(s), signals: none',
                'groups: 1',
                '  group 1: 1 file(s), 2 changed line(s), rules: errors',
                '    src/app.ts',
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('previews a forced effort and the risk signals', (context) =>
        Effect.gen(function* () {
            const { repository, publish } = yield* recordedFixture(context, {
                '.loopfab/config.yaml': "version: 1\nreview:\n  sensitive: ['src/auth/**']\n",
            })
            publish({ 'src/auth/token.ts': 'one\n' })

            const auto = yield* previewReview(repository, 'fix-widget')
            const led = yield* previewReview(repository, 'fix-widget', Option.some('led'))

            expect(auto).toContain('effort: solo+, 1 changed line(s), 1 file(s), 1 area(s), signals: sensitive')
            expect(led).toContain('effort: led (forced), 1 changed line(s), 1 file(s), 1 area(s), signals: sensitive')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('names the limit of a file too large to review', (context) =>
        Effect.gen(function* () {
            const { repository, publish } = yield* recordedFixture(context, {
                '.loopfab/config.yaml': 'version: 1\nreview:\n  maxFileLines: 2\n',
            })
            publish({ 'src/big.ts': 'one\ntwo\nthree\n', 'src/one.ts': 'one\n' })

            const lines = yield* previewReview(repository, 'fix-widget')

            expect(lines.slice(4)).toEqual([
                'files: 1 reviewed, 1 skipped',
                '  skip   src/big.ts: too-large (3 changed line(s), limit 2)',
                '  review src/one.ts: 1 changed line(s), rules: none',
                'effort: solo, 1 changed line(s), 1 file(s), 1 area(s), signals: none',
                'groups: 1',
                '  group 1: 1 file(s), 1 changed line(s), rules: none',
                '    src/one.ts',
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses a work item without a build record', (context) =>
        Effect.gen(function* () {
            const { repository } = repositoryFixture(context)

            const refusal = yield* previewReview(repository, 'fix-widget').pipe(Effect.flip)

            expect(refusal).toMatchObject({ _tag: 'Refused', reason: 'no build run recorded for fix-widget' })
        }),
    )

    it.effect('refuses a work item without a build branch', (context) =>
        Effect.gen(function* () {
            const { repository } = yield* recordedFixture(context)

            const refusal = yield* previewReview(repository, 'fix-widget').pipe(Effect.flip)

            expect(refusal).toMatchObject({
                reason: `fix-widget has no published build: ${BRANCH} does not exist`,
            })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses an invalid rule with its path', (context) =>
        Effect.gen(function* () {
            const { repository, publish } = yield* recordedFixture(context, {
                '.loopfab/review/rules/bad.md': "---\npaths: ['**']\n---\n",
            })
            publish({ 'src/app.ts': 'app\n' })

            const refusal = yield* previewReview(repository, 'fix-widget').pipe(Effect.flip)

            expect(refusal).toMatchObject({ reason: '.loopfab/review/rules/bad.md: has no rule text' })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses an invalid work item id', (context) =>
        Effect.gen(function* () {
            const { repository } = repositoryFixture(context)

            const refusal = yield* previewReview(repository, '../x').pipe(Effect.flip)

            expect(refusal).toMatchObject({ reason: '../x is not a valid work item id' })
        }),
    )
})

const FINDING: Finding = {
    path: 'src/app.ts',
    code: 'two',
    severity: 'high',
    category: 'bug',
    message: 'Two is off by one.',
    suggestion: 'Use one.\nOr three.',
    startLine: 2,
    endLine: 2,
}

const outcomeOf = (
    input: ReviewInput,
    tag: ReviewOutcome['_tag'],
    findings: readonly Finding[] = [],
): ReviewOutcome => ({
    _tag: tag,
    base: input.base,
    head: input.head,
    grouping: 'fixed',
    groups: [
        { files: ['src/app.ts'], rules: [], rounds: [], done: tag !== 'quota' },
        { files: ['src/b.ts'], rules: [], rounds: [], done: false },
    ],
    findings,
    unanchored: 0,
    outOfScope: 0,
    dropped: [],
    rejectedDrops: 0,
    incompleteGroups: tag === 'incomplete' ? [2] : [],
})

const reviewFinding = (message: string): Finding => ({
    path: 'src/app.ts',
    code: 'x',
    severity: 'high',
    category: 'bug',
    message,
    startLine: 4,
    endLine: 4,
})

const reviewRequest = (cwd: string, overrides: Partial<ReviewRequest> = {}): ReviewRequest => ({
    cwd,
    id: 'fix-widget',
    baseUrl: 'https://api.example/v1',
    key: Option.some(Redacted.make('secret-key')),
    model: Option.some('model-a'),
    agentImage: Option.some(IMAGE),
    agentTimeoutSeconds: Option.none(),
    dns: Option.none(),
    dnsAllowPrivate: false,
    rounds: Option.none(),
    effort: Option.none(),
    ...overrides,
})

const recordingReview = (reply: (input: ReviewInput) => ReturnType<Review>) => {
    const inputs: ReviewInput[] = []

    const review: Review = (input) => {
        inputs.push(input)

        return reply(input)
    }

    return { inputs, review }
}

describe('loopfab review', () => {
    it.effect('reviews the recorded base against the build branch and prints the findings', (context) =>
        Effect.gen(function* () {
            const { repository, base, publish } = yield* recordedFixture(context)
            const head = publish({ 'src/app.ts': 'one\ntwo\n' })
            const { inputs, review } = recordingReview((input) =>
                Effect.succeed(outcomeOf(input, 'findings', [FINDING])),
            )

            const result = yield* reviewWork(reviewRequest(repository), review)

            expect(inputs).toHaveLength(1)
            expect(inputs[0]).toMatchObject({
                repository,
                id: 'fix-widget',
                base,
                head,
                rounds: 2,
                conformance: Option.some({ directory: 'openspec/changes/fix-widget' }),
                agentVm: { label: 'agent', image: IMAGE, allow: [{ host: 'api.example', port: 443 }] },
            })
            expect(reviewOutputLines(result.id, result.outcome)).toEqual([
                'review fix-widget: 1 finding(s), 2 group(s)',
                '[fix-widget] - [high bug] src/app.ts:2: Two is off by one.',
                '[fix-widget]   suggestion:',
                '[fix-widget]     Use one.',
                '[fix-widget]     Or three.',
            ])
            expect(reviewExitCode(result.outcome)).toBe(4)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('takes the rounds from the flag, then the config', (context) =>
        Effect.gen(function* () {
            const { repository, publish } = yield* recordedFixture(context, {
                '.loopfab/config.yaml': 'version: 1\nreview:\n  rounds: 1\n',
            })
            publish({ 'src/app.ts': 'one\n' })
            const { inputs, review } = recordingReview((input) => Effect.succeed(outcomeOf(input, 'clean')))

            yield* reviewWork(reviewRequest(repository), review)
            yield* reviewWork(reviewRequest(repository, { rounds: Option.some(3) }), review)

            expect(inputs.map((input) => input.rounds)).toEqual([1, 3])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('takes the effort from the flag over the config', (context) =>
        Effect.gen(function* () {
            const { repository, publish } = yield* recordedFixture(context, {
                '.loopfab/config.yaml': "version: 1\nreview:\n  effort: solo\n  sensitive: ['src/auth/**']\n",
            })
            publish({ 'src/app.ts': 'one\n' })
            const { inputs, review } = recordingReview((input) => Effect.succeed(outcomeOf(input, 'clean')))

            yield* reviewWork(reviewRequest(repository), review)
            yield* reviewWork(reviewRequest(repository, { effort: Option.some('led') }), review)

            expect(inputs.map((input) => input.effort)).toEqual([
                { mode: 'solo', sensitive: ['src/auth/**'] },
                { mode: 'led', sensitive: ['src/auth/**'] },
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('sizes the reviewer VMs from the agent config', (context) =>
        Effect.gen(function* () {
            const { repository, publish } = yield* recordedFixture(context, {
                '.loopfab/config.yaml': 'version: 1\nagent:\n  cpus: 2\n  memoryMib: 4096\n',
            })
            publish({ 'src/app.ts': 'one\n' })
            const { inputs, review } = recordingReview((input) => Effect.succeed(outcomeOf(input, 'clean')))

            yield* reviewWork(reviewRequest(repository), review)

            expect(inputs[0]?.agentVm).toMatchObject({ cpus: 2, memoryMib: 4096 })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect.each([
        { $name: 'clean', tag: 'clean', line: 'review fix-widget: clean, 2 group(s)', code: 0 },
        {
            $name: 'incomplete',
            tag: 'incomplete',
            line: 'review fix-widget: incomplete, 0 finding(s), 1 of 2 group(s) not finished: group 2',
            code: 4,
        },
        { $name: 'quota', tag: 'quota', line: 'review fix-widget: quota, 0 of 2 group(s) done', code: 3 },
    ] as const)('reports a $name review', ({ tag, line, code }, context) =>
        Effect.gen(function* () {
            const { repository, publish } = yield* recordedFixture(context)
            publish({ 'src/app.ts': 'one\n' })
            const { review } = recordingReview((input) => Effect.succeed(outcomeOf(input, tag)))

            const result = yield* reviewWork(reviewRequest(repository), review)

            expect(reviewOutputLines(result.id, result.outcome)).toEqual([line])
            expect(reviewExitCode(result.outcome)).toBe(code)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('prints spec conformance findings after the code findings', () =>
        Effect.sync(() => {
            const input = { base: 'b'.repeat(40), head: 'c'.repeat(40) } as ReviewInput
            const outcome: ReviewOutcome = {
                ...outcomeOf(input, 'findings', [reviewFinding('Two is off by one.')]),
                conformance: {
                    status: 'complete',
                    unanchored: 1,
                    findings: [
                        {
                            dimension: 'completeness',
                            severity: 'high',
                            requirement: 'Show the name',
                            message: 'The name is never shown.',
                        },
                        {
                            dimension: 'correctness',
                            severity: 'medium',
                            requirement: 'Total every item',
                            message: 'The first item is skipped.',
                            path: 'src/total.ts',
                            startLine: 3,
                            endLine: 4,
                            suggestion: 'Start at zero.',
                        },
                    ],
                },
            }

            expect(reviewOutputLines('a', outcome)).toEqual([
                'review a: 3 finding(s), 2 group(s)',
                '[a] - [high bug] src/app.ts:4: Two is off by one.',
                '[a] conformance:',
                '[a] - [high completeness] Show the name: The name is never shown.',
                '[a] - [medium correctness] Total every item: The first item is skipped.',
                '[a]   at: src/total.ts:3-4',
                '[a]   suggestion:',
                '[a]     Start at zero.',
                'dropped 1 conformance finding(s) whose code was not found',
            ])
            expect(reviewStatusLines('a', { status: 'finished', outcome })).toContain('conformance: complete')
        }),
    )

    it.effect('names an unchecked spec conformance in an incomplete review', () =>
        Effect.sync(() => {
            const input = { base: 'b'.repeat(40), head: 'c'.repeat(40) } as ReviewInput
            const outcome: ReviewOutcome = {
                ...outcomeOf(input, 'incomplete'),
                incompleteGroups: [],
                conformance: { status: 'incomplete', reason: 'report', findings: [], unanchored: 0 },
            }

            expect(reviewOutputLines('a', outcome)[0]).toBe(
                'review a: incomplete, 0 finding(s), spec conformance not checked',
            )
        }),
    )

    it.effect('prints clusters with their findings and a skipped aggregation', () =>
        Effect.sync(() => {
            const input = { base: 'b', head: 'h' } as ReviewInput
            const first = reviewFinding('first problem')
            const second = { ...reviewFinding('second problem'), severity: 'critical' as const }
            const requirement = {
                dimension: 'completeness' as const,
                severity: 'high' as const,
                requirement: 'Show the name',
                message: 'The name is never shown.',
            }
            const outcome: ReviewOutcome = {
                ...outcomeOf(input, 'findings', [first, second]),
                conformance: { status: 'complete', findings: [requirement], unanchored: 0 },
                aggregation: { status: 'complete', clusters: [] },
                clusters: [
                    {
                        title: 'Shared helper',
                        cause: 'one helper is wrong',
                        fix: 'fix the helper',
                        specConflict: true,
                        severity: 'critical',
                        findings: [first, second],
                        conformance: [requirement],
                    },
                ],
            }

            expect(reviewOutputLines('a', outcome)).toEqual([
                'review a: 3 finding(s), 2 group(s)',
                '[a] clusters:',
                '[a] - [critical] Shared helper (3 finding(s))',
                '[a]   cause: one helper is wrong',
                '[a]   fix: fix the helper',
                '[a]   conflicts with the spec change',
                '[a]     - [high bug] src/app.ts:4: first problem',
                '[a]     - [critical bug] src/app.ts:4: second problem',
                '[a]     - [high completeness] Show the name: The name is never shown.',
            ])
            expect(reviewStatusLines('a', { status: 'finished', outcome })).toContain('aggregation: complete')

            const skipped: ReviewOutcome = {
                ...outcomeOf(input, 'findings', [first]),
                aggregation: { status: 'skipped', reason: 'invalid', clusters: [] },
                clusters: [],
            }

            expect(reviewOutputLines('a', skipped)).toEqual([
                'review a: 1 finding(s), 2 group(s)',
                '[a] - [high bug] src/app.ts:4: first problem',
                'aggregation skipped (invalid): findings are listed one by one',
            ])
            expect(reviewStatusLines('a', { status: 'finished', outcome: skipped })).toContain(
                'aggregation: skipped (invalid)',
            )
        }),
    )

    it.effect('prints how many findings were dropped as unanchored', () =>
        Effect.sync(() => {
            const input = { base: 'b', head: 'h' } as ReviewInput

            expect(reviewOutputLines('a', { ...outcomeOf(input, 'clean'), unanchored: 2 })).toEqual([
                'review a: clean, 2 group(s)',
                'dropped 2 finding(s) not anchored to a changed line',
            ])
        }),
    )

    it.effect('names the effort tier in the output', () =>
        Effect.sync(() => {
            const input = { base: 'b', head: 'h' } as ReviewInput

            expect(reviewOutputLines('a', { ...outcomeOf(input, 'clean'), effort: 'led' })).toEqual([
                'review a: clean, 2 group(s), effort led',
            ])
        }),
    )

    it.effect('prints confidence below high, the cited rule and the out of scope count', () =>
        Effect.sync(() => {
            const input = { base: 'b', head: 'h' } as ReviewInput
            const cited: Finding = {
                ...reviewFinding('Errors lose context.'),
                confidence: 'low',
                rule: { id: 'errors', quote: 'Errors carry context.' },
            }
            const sure: Finding = { ...reviewFinding('Sure.'), confidence: 'high', startLine: 5, endLine: 5 }

            expect(reviewOutputLines('a', { ...outcomeOf(input, 'findings', [cited, sure]), outOfScope: 2 })).toEqual([
                'review a: 2 finding(s), 2 group(s)',
                '[a] - [high bug, low confidence] src/app.ts:4: Errors lose context.',
                '[a]   rule: errors',
                '[a] - [high bug] src/app.ts:5: Sure.',
                'dropped 2 style or documentation finding(s) that cite no review rule',
            ])
        }),
    )

    it.effect('names unfinished lens groups in the outcome line', () =>
        Effect.sync(() => {
            const input = { base: 'b', head: 'h' } as ReviewInput
            const outcome: ReviewOutcome = {
                ...outcomeOf(input, 'incomplete'),
                groups: [
                    { files: ['src/app.ts'], rules: [], rounds: [], done: true },
                    { files: ['src/b.ts'], rules: [], rounds: [], done: true },
                    { files: ['src/app.ts', 'src/b.ts'], rules: [], rounds: [], done: true, lens: 'contracts' },
                ],
                incompleteGroups: [2, 3],
            }

            expect(reviewOutputLines('a', outcome)[0]).toBe(
                'review a: incomplete, 0 finding(s), 2 of 3 group(s) not finished: group 2, lens contracts',
            )
        }),
    )

    it.effect('prints the verdict after the findings and names lens groups in the status', () =>
        Effect.sync(() => {
            const input = { base: 'b', head: 'h' } as ReviewInput
            const base = outcomeOf(input, 'findings', [reviewFinding('Missing guard.')])
            const outcome: ReviewOutcome = {
                ...base,
                effort: 'led',
                grouping: 'lead',
                groups: [
                    { files: ['src/app.ts'], rules: [], rounds: [], done: true, brief: 'brief' },
                    { files: ['src/app.ts'], rules: ['secrets'], rounds: [], done: true, lens: 'security' },
                ],
                judge: { status: 'complete', verdict: 'incorrect', explanation: 'The guard is missing.' },
            }

            expect(reviewOutputLines('a', outcome)).toEqual([
                'review a: 1 finding(s), 2 group(s), effort led',
                '[a] - [high bug] src/app.ts:4: Missing guard.',
                'verdict: incorrect',
                '    The guard is missing.',
            ])

            const status = reviewStatusLines('a', { status: 'finished', outcome })

            expect(status).toContain('grouping: lead')
            expect(status).toContain('lens security: done, 0 round(s), files: src/app.ts, rules: secrets')
            expect(status.slice(-3)).toEqual([
                'verdict: incorrect',
                '    The guard is missing.',
                'history: git log refs/loopfab/runs/review/a',
            ])
            expect(reviewOutputLines('a', { ...outcome, judge: { status: 'skipped', reason: 'agent' } }).at(-1)).toBe(
                'judge skipped (agent): findings were not checked or clustered',
            )
        }),
    )

    it.effect('prints the filtered count and lists dropped findings in the status', () =>
        Effect.sync(() => {
            const input = { base: 'b', head: 'h' } as ReviewInput
            const kept = reviewFinding('kept problem')
            const outcome: ReviewOutcome = {
                ...outcomeOf(input, 'findings', [kept]),
                dropped: [
                    {
                        ...reviewFinding('disproved problem'),
                        reason: 'the null case returns early',
                        evidence: { path: 'src/app.ts', startLine: 2, endLine: 3 },
                    },
                ],
                rejectedDrops: 1,
            }

            expect(reviewOutputLines('a', outcome)).toEqual([
                'review a: 1 finding(s), 2 group(s)',
                '[a] - [high bug] src/app.ts:4: kept problem',
                'filter dropped 1 finding(s) and rejected 1 drop proposal(s)',
            ])
            expect(reviewExitCode(outcome)).toBe(4)
            expect(
                reviewStatusLines('a', { status: 'finished', outcome }).filter((line) => !line.startsWith('history')),
            ).toEqual(
                expect.arrayContaining([
                    '- dropped [high bug] src/app.ts:4: disproved problem',
                    '  reason: the null case returns early',
                    '  evidence: src/app.ts:2-3',
                ]),
            )
        }),
    )

    it.effect.each([
        { $name: 'no API key', overrides: { key: Option.none() }, reason: 'set OPENAI_API_KEY to the API key' },
        {
            $name: 'no model',
            overrides: { model: Option.none() },
            reason: 'set the model with --model, LOOPFAB_MODEL or agent.model in .loopfab/config.yaml',
        },
        {
            $name: 'an insecure base URL',
            overrides: { baseUrl: 'http://api.example/v1' },
            reason: 'the base URL must use https and carry no credentials',
        },
    ])('refuses $name before reviewing', ({ overrides, reason }, context) =>
        Effect.gen(function* () {
            const { repository, publish } = yield* recordedFixture(context)
            publish({ 'src/app.ts': 'one\n' })
            const { inputs, review } = recordingReview((input) => Effect.succeed(outcomeOf(input, 'clean')))

            const refusal = yield* reviewWork(reviewRequest(repository, overrides), review).pipe(Effect.flip)

            expect(refusal).toMatchObject({ _tag: 'Refused', reason })
            expect(inputs).toEqual([])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect.each(['failure', 'refused', 'preview', 'quota'] as const)(
        'reports the work item for review %s',
        (mode, context) =>
            Effect.gen(function* () {
                const { repository, publish } = yield* recordedFixture(context)

                if (mode !== 'preview') {
                    publish({ 'src/app.ts': 'one\n' })
                }

                const cwd = vi.spyOn(process, 'cwd').mockReturnValue(repository)
                context.onTestFinished(() => cwd.mockRestore())
                const events: unknown[] = []
                const argv = [
                    'review',
                    'fix-widget',
                    '--json',
                    ...(mode === 'preview'
                        ? ['--preview']
                        : ['--rounds', '2', '--model', 'model-a', '--agent-image', IMAGE]),
                ]
                const cli = Command.runWith(
                    makeCli(
                        {
                            build: () => Effect.die('unexpected build'),
                            spec: () => Effect.die('unexpected spec'),
                            archive: () => Effect.die('unexpected archive'),
                            verify: () => Effect.die('unexpected verify'),
                            review:
                                mode === 'quota'
                                    ? paused
                                    : () =>
                                          Effect.fail(
                                              mode === 'refused'
                                                  ? new ReviewRefused({ reason: 'invalid rules' })
                                                  : new StageFailure({ phase: 'check', operation: 'create-review-vm' }),
                                          ),
                            ask: Option.none(),
                        },
                        (channel, text) =>
                            Effect.sync(() => {
                                if (channel === 'stdout') {
                                    events.push(JSON.parse(text))
                                }
                            }),
                        argv,
                    ),
                    { version: '0.0.0', renderErrors: false },
                )
                const error = yield* cli(argv).pipe(
                    Effect.provide(
                        Layer.mergeAll(
                            NodeServices.layer,
                            ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENAI_API_KEY: 'fake-key' })),
                        ),
                    ),
                    Effect.flip,
                )

                const exitCode = { quota: 3, failure: 1, refused: 2, preview: 2 }[mode]
                const outcome = { quota: 'quota', failure: 'failed', refused: 'refused', preview: 'refused' }[mode]
                expect(error).toMatchObject({ _tag: 'RunEnded', code: exitCode })

                if (mode === 'refused') {
                    expect(events).toContainEqual(
                        expect.objectContaining({ type: 'stage.ended', data: { outcome: 'refused' } }),
                    )
                }

                expect(events.at(-1)).toMatchObject({
                    type: 'command.ended',
                    workItem: 'fix-widget',
                    data: { outcome, exitCode, ...(mode === 'quota' && { rerunArgs: ['loopfab', ...argv] }) },
                })
            }).pipe(Effect.provide(sandbox)),
    )

    it.effect('passes a stage failure through', (context) =>
        Effect.gen(function* () {
            const { repository, publish } = yield* recordedFixture(context)
            publish({ 'src/app.ts': 'one\n' })
            const failure = new StageFailure({ phase: 'check', operation: 'create-review-vm' })
            const { review } = recordingReview(() => Effect.fail(failure))

            const error = yield* reviewWork(reviewRequest(repository), review).pipe(Effect.flip)

            expect(error).toBe(failure)
        }).pipe(Effect.provide(sandbox)),
    )
})

const paused: Review = (input) =>
    runReview({ ...input, bindAgent: () => makeAgentFake(() => Effect.fail(new Quota())) })

describe('loopfab status for reviews', () => {
    it.effect('lists and shows a review paused on quota', (context) =>
        Effect.gen(function* () {
            const { repository, base, publish } = yield* recordedFixture(context)
            const head = publish({ 'src/app.ts': 'one\n' })
            const result = yield* reviewWork(reviewRequest(repository), paused)

            expect(result.outcome._tag).toBe('quota')

            const list = yield* showStatus(repository, Option.none())

            expect(list).toContain('review\tfix-widget\tpaused\tquota')

            const shown = yield* showStatus(repository, Option.some('fix-widget'))
            const start = shown.indexOf('stage: review') - 1

            expect(shown.slice(start, start + 10)).toEqual([
                'run: fix-widget',
                'stage: review',
                'status: paused',
                `base: ${base}`,
                `head: ${head}`,
                'effort: solo',
                'grouping: fixed',
                'outcome: quota, 0 of 1 group(s) done',
                'group 1: pending, 0 round(s), files: src/app.ts',
                'history: git log refs/loopfab/runs/review/fix-widget',
            ])
        }).pipe(Effect.provide(sandbox)),
    )
})
