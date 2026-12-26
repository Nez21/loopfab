import { describe, expect, it } from '@effect/vitest'
import { StageFailure, runBuild } from '@loopfab/build'
import { Quota } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { runVerify } from '@loopfab/verify'
import type { AcceptanceItem, RecordedVerify, VerifyInput, VerifyOutcome } from '@loopfab/verify'
import { Effect, Option, Redacted } from 'effect'
import type { TestContext } from 'vitest'

import type { VerifyRequest } from '../request.ts'
import { runIssue } from '../run.ts'
import type { Build } from '../run.ts'
import { showStatus } from '../status.ts'
import {
    clarifyFeedback,
    describeVerify,
    verifyExitCode,
    verifyFeedback,
    verifyOutputLines,
    verifyResultLines,
    verifyStatusLines,
    verifyWork,
} from '../verify.ts'
import type { Verify } from '../verify.ts'

import { IMAGE, repositoryFixture, write } from './fixture.ts'

const sandbox = makeSandboxFake({
    scripts: [
        { argv: ['git'], reply: {} },
        { argv: ['rm'], reply: {} },
    ],
}).layer

const BRANCH = 'loopfab/build/fix-widget'

const CHECK_IMAGE = `check@sha256:${'1'.repeat(64)}`

const quota: Build = (input) => runBuild({ ...input, bindAgent: () => makeAgentFake(() => Effect.fail(new Quota())) })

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

const verifyRequest = (cwd: string, overrides: Partial<VerifyRequest> = {}): VerifyRequest => ({
    cwd,
    id: 'fix-widget',
    baseUrl: 'https://api.example/v1',
    key: Option.some(Redacted.make('secret-key')),
    model: Option.some('model-a'),
    agentImage: Option.some(IMAGE),
    checkImage: Option.none(),
    agentTimeoutSeconds: Option.none(),
    dns: Option.none(),
    dnsAllowPrivate: false,
    acceptance: { command: Option.some('node --test $LOOPFAB_TEST_FILES'), timeoutSeconds: Option.none() },
    maxRepairs: Option.none(),
    ...overrides,
})

const recordingVerify = (reply: (input: VerifyInput) => ReturnType<Verify>) => {
    const inputs: VerifyInput[] = []

    const verify: Verify = (input) => {
        inputs.push(input)

        return reply(input)
    }

    return { inputs, verify }
}

const PLAN: readonly AcceptanceItem[] = [
    {
        id: 'sc:aaaaaaaa',
        capability: 'greet',
        requirement: 'Greet by name',
        scenario: 'Named greeting',
        operation: 'added',
        text: 'WHEN a name is given THEN it greets by name',
    },
    {
        id: 'sc:bbbbbbbb',
        capability: 'greet',
        requirement: 'Greet by name',
        scenario: 'Anonymous greeting',
        operation: 'added',
        text: 'WHEN no name is given THEN it greets the world',
    },
]

const FAILED: VerifyOutcome = {
    _tag: 'failed',
    id: 'fix-widget',
    base: 'b'.repeat(40),
    head: 'h'.repeat(40),
    items: [
        { id: 'sc:aaaaaaaa', verdict: 'fail', message: 'expected "Hello, Ada"\nreceived "Hello"' },
        { id: 'sc:bbbbbbbb', verdict: 'pass' },
    ],
    orphans: ['sc:cccccccc'],
    tests: { branch: 'loopfab/verify/fix-widget', commit: 't'.repeat(40) },
}

describe('loopfab verify', () => {
    it.effect('verifies the recorded base against the build branch with the configured acceptance', (context) =>
        Effect.gen(function* () {
            const { repository, base, publish } = yield* recordedFixture(context, {
                '.loopfab/config.yaml':
                    "version: 1\nbuild:\n  check:\n    image: '" +
                    CHECK_IMAGE +
                    "'\nverify:\n  acceptance:\n    command: npm test\n    paths: ['spec/**']\n    timeoutSeconds: 30\n  maxRepairs: 2\n",
            })
            const head = publish({ 'src/app.ts': 'one\n' })
            const { inputs, verify } = recordingVerify((input) =>
                Effect.succeed({ _tag: 'skipped', id: input.id, base: input.base, head: input.head }),
            )

            const result = yield* verifyWork(
                verifyRequest(repository, { acceptance: { command: Option.none(), timeoutSeconds: Option.none() } }),
                verify,
            )

            expect(inputs[0]).toMatchObject({
                repository,
                id: 'fix-widget',
                base,
                head,
                checkImage: CHECK_IMAGE,
                acceptance: { command: 'npm test', paths: ['spec/**'], timeoutMs: 30_000 },
                maxRepairs: 2,
                agentVm: { image: IMAGE },
            })
            expect(verifyOutputLines(result)).toEqual([
                'verify fix-widget: skipped',
                'no spec change or no scenario to verify',
            ])
            expect(verifyExitCode(result.outcome)).toBe(0)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('takes the flags over the config and defaults the test paths', (context) =>
        Effect.gen(function* () {
            const { repository, publish } = yield* recordedFixture(context, {
                '.loopfab/config.yaml': 'version: 1\nverify:\n  acceptance:\n    command: npm test\n',
            })
            publish({ 'src/app.ts': 'one\n' })
            const { inputs, verify } = recordingVerify((input) =>
                Effect.succeed({ _tag: 'skipped', id: input.id, base: input.base, head: input.head }),
            )

            yield* verifyWork(
                verifyRequest(repository, {
                    acceptance: { command: Option.some('pnpm vitest'), timeoutSeconds: Option.some(5) },
                    maxRepairs: Option.some(0),
                }),
                verify,
            )

            expect(inputs[0]?.acceptance).toMatchObject({ command: 'pnpm vitest', timeoutMs: 5000 })
            expect(inputs[0]?.acceptance.paths).toContain('**/tests/**')
            expect(inputs[0]?.maxRepairs).toBe(0)
            expect(inputs[0]?.checkImage).toBe(IMAGE)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect.each([
        {
            name: 'no acceptance command',
            publish: true,
            overrides: { acceptance: { command: Option.none(), timeoutSeconds: Option.none() } },
            reason: 'set the acceptance test command with --acceptance or verify.acceptance.command in .loopfab/config.yaml',
        },
        {
            name: 'no published build',
            publish: false,
            overrides: {},
            reason: 'fix-widget has no published build: loopfab/build/fix-widget does not exist',
        },
    ])('refuses $name before verifying', ({ publish: shouldPublish, overrides, reason }, context) =>
        Effect.gen(function* () {
            const { repository, publish } = yield* recordedFixture(context)

            if (shouldPublish) {
                publish({ 'src/app.ts': 'one\n' })
            }

            const { inputs, verify } = recordingVerify(() => Effect.die('unexpected verify'))

            const refusal = yield* verifyWork(verifyRequest(repository, overrides), verify).pipe(Effect.flip)

            expect(refusal).toMatchObject({ _tag: 'Refused', reason })
            expect(inputs).toEqual([])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('passes a stage failure through', (context) =>
        Effect.gen(function* () {
            const { repository, publish } = yield* recordedFixture(context)
            publish({ 'src/app.ts': 'one\n' })
            const failure = new StageFailure({ phase: 'check', operation: 'create-verify-vm' })
            const { verify } = recordingVerify(() => Effect.fail(failure))

            const error = yield* verifyWork(verifyRequest(repository), verify).pipe(Effect.flip)

            expect(error).toBe(failure)
        }).pipe(Effect.provide(sandbox)),
    )
})

describe('verify output', () => {
    it('lists each scenario verdict with its names, the orphans and the tests branch', () => {
        expect(verifyOutputLines({ id: 'fix-widget', outcome: FAILED, plan: PLAN })).toEqual([
            'verify fix-widget: failed',
            '[fail] greet / Greet by name / Named greeting (sc:aaaaaaaa)',
            '    expected "Hello, Ada"',
            '    received "Hello"',
            '[pass] greet / Greet by name / Anonymous greeting (sc:bbbbbbbb)',
            'orphan: sc:cccccccc',
            `tests: loopfab/verify/fix-widget ${'t'.repeat(40)}`,
        ])
    })

    it('prints the reason under a scenario declared not testable', () => {
        const outcome: VerifyOutcome = {
            _tag: 'passed',
            id: 'fix-widget',
            base: 'b',
            head: 'h',
            items: [
                { id: 'sc:aaaaaaaa', verdict: 'pass' },
                { id: 'sc:bbbbbbbb', verdict: 'not-testable', message: 'needs a real model' },
            ],
            orphans: [],
            tests: { branch: 'loopfab/verify/fix-widget', commit: 't' },
        }

        expect(verifyOutputLines({ id: 'fix-widget', outcome, plan: PLAN })).toEqual([
            'verify fix-widget: passed',
            '[pass] greet / Greet by name / Named greeting (sc:aaaaaaaa)',
            '[not-testable] greet / Greet by name / Anonymous greeting (sc:bbbbbbbb)',
            '    needs a real model',
            'tests: loopfab/verify/fix-widget t',
        ])
    })

    it('prints conformance findings after the scenarios and exits 4 on a high one', () => {
        const outcome: VerifyOutcome = {
            _tag: 'failed',
            id: 'fix-widget',
            base: 'b',
            head: 'h',
            items: [{ id: 'sc:aaaaaaaa', verdict: 'pass' }],
            orphans: [],
            conformance: {
                status: 'checked',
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

        expect(verifyOutputLines({ id: 'fix-widget', outcome, plan: PLAN })).toEqual([
            'verify fix-widget: failed',
            '[pass] greet / Greet by name / Named greeting (sc:aaaaaaaa)',
            'conformance:',
            '- [high completeness] Show the name: The name is never shown.',
            '- [medium correctness] Total every item: The first item is skipped.',
            '  at: src/total.ts:3-4',
            '  suggestion:',
            '    Start at zero.',
            'dropped 1 conformance finding(s) whose code was not found',
        ])
        expect(verifyExitCode(outcome)).toBe(4)
    })

    it('says when spec conformance was not checked', () => {
        const outcome: VerifyOutcome = {
            _tag: 'passed',
            id: 'fix-widget',
            base: 'b',
            head: 'h',
            items: [],
            orphans: [],
            conformance: { status: 'not-checked', reason: 'report', findings: [], unanchored: 0 },
        }

        expect(verifyOutputLines({ id: 'fix-widget', outcome, plan: PLAN })).toEqual([
            'verify fix-widget: passed',
            'spec conformance not checked',
        ])
    })

    it('names the reason of an inconclusive scenario', () => {
        const outcome: VerifyOutcome = {
            _tag: 'inconclusive',
            id: 'fix-widget',
            base: 'b',
            head: 'h',
            items: [{ id: 'sc:aaaaaaaa', verdict: 'inconclusive', reason: 'passes-on-base' }],
            orphans: [],
        }

        expect(verifyOutputLines({ id: 'fix-widget', outcome, plan: PLAN })).toEqual([
            'verify fix-widget: inconclusive',
            '[inconclusive] greet / Greet by name / Named greeting (sc:aaaaaaaa) [passes-on-base]',
        ])
        expect(verifyExitCode(outcome)).toBe(4)
    })

    it.each([
        [{ _tag: 'plan-failed', detail: 'openspec exited 1' }, ['detail: openspec exited 1'], 4],
        [{ _tag: 'agent-error', reason: 'turn-failed', exitCode: 2 }, ['reason: turn-failed, exit code 2'], 4],
        [{ _tag: 'invalid-candidate', path: 'vitest.config.ts' }, ['path: vitest.config.ts'], 4],
        [{ _tag: 'quota' }, [], 3],
        [{ _tag: 'branch-conflict' }, [], 4],
        [{ _tag: 'passed', items: [], orphans: [] }, [], 0],
    ] as const)('prints %j', (ended, lines, exitCode) => {
        const outcome = { ...ended, id: 'fix-widget', base: 'b', head: 'h' } as VerifyOutcome

        expect(verifyOutputLines({ id: 'fix-widget', outcome, plan: PLAN })).toEqual([
            `verify fix-widget: ${ended._tag}`,
            ...lines,
        ])
        expect(verifyExitCode(outcome)).toBe(exitCode)
    })
})

describe('verify in a workflow', () => {
    it('feeds the build the failed scenarios with what was observed and no test source', () => {
        const feedback = verifyFeedback(FAILED, PLAN)

        expect(feedback).toBe(
            [
                `The acceptance tests of the build at ${'h'.repeat(40)} failed these scenarios:`,
                '',
                '- greet / Greet by name / Named greeting (sc:aaaaaaaa)',
                '    WHEN a name is given THEN it greets by name',
                '  Observed:',
                '    expected "Hello, Ada"',
                '    received "Hello"',
                '',
                `If a failed scenario's test checks something the scenario does not say, you may dispute it: add a line \`- [sc:0123abcd] "<words quoted from the scenario>" <reason>\` to \`.loopfab-build/disputes.md\`. Dispute only when the scenario text supports you; fix the code otherwise.`,
            ].join('\n'),
        )
        expect(feedback).not.toContain('Anonymous greeting')
        expect(feedback).not.toContain('test(')
    })

    it('lists the rulings on earlier disputes in the feedback, prints them and counts them', () => {
        const disputed: VerifyOutcome = {
            ...FAILED,
            disputes: [
                { id: 'sc:aaaaaaaa', ruling: 'code-wrong', reason: 'the test matches the scenario' },
                { id: 'line 2', ruling: 'rejected', reason: 'the line is not a dispute' },
            ],
        }

        expect(verifyFeedback(disputed, PLAN)).toContain(
            [
                'Rulings on the disputes of the previous build:',
                '',
                '- sc:aaaaaaaa: code-wrong',
                '    the test matches the scenario',
                '',
                '- line 2: rejected',
                '    the line is not a dispute',
            ].join('\n'),
        )
        expect(verifyResultLines(disputed, PLAN)).toContain('[dispute] sc:aaaaaaaa code-wrong')
        expect(describeVerify(disputed)).toBe('failed, 1 of 2 scenario(s) passed, 2 disputed')
    })

    it('asks the spec to clarify an ambiguous scenario with both sides of the dispute', () => {
        const outcome: VerifyOutcome = {
            _tag: 'plan-disputed',
            id: 'fix-widget',
            base: 'b',
            head: 'h',
            disputes: [
                {
                    id: 'sc:aaaaaaaa',
                    ruling: 'spec-ambiguous',
                    reason: 'the scenario does not say where the greeting goes',
                    quote: 'it greets by name',
                    claim: 'the test reads stderr',
                },
            ],
        }

        expect(clarifyFeedback(outcome.disputes, PLAN)).toBe(
            [
                'The builder disputed these scenarios and a reviewer found them ambiguous. Make each one say exactly what is expected:',
                '',
                '- greet / Greet by name / Named greeting (sc:aaaaaaaa)',
                '    WHEN a name is given THEN it greets by name',
                '  Builder quoted: "it greets by name"',
                "  Builder's reason: the test reads stderr",
                '  Reviewer: the scenario does not say where the greeting goes',
            ].join('\n'),
        )
        expect(verifyResultLines(outcome, PLAN)).toEqual([
            '[dispute] sc:aaaaaaaa spec-ambiguous',
            '    the scenario does not say where the greeting goes',
        ])
        expect(verifyExitCode(outcome)).toBe(4)
    })

    it('marks a scenario that passed before the change as a regression', () => {
        const regression: VerifyOutcome = {
            ...FAILED,
            items: [{ id: 'sc:bbbbbbbb', verdict: 'fail', reason: 'regression' }],
        }

        expect(verifyFeedback(regression, PLAN)).toContain(
            '- greet / Greet by name / Anonymous greeting (sc:bbbbbbbb) (passed before the change)',
        )
    })

    it('counts scenarios declared not testable in a step summary', () => {
        const outcome: VerifyOutcome = {
            ...FAILED,
            _tag: 'passed',
            items: [
                { id: 'sc:aaaaaaaa', verdict: 'pass' },
                { id: 'sc:bbbbbbbb', verdict: 'not-testable', message: 'needs a real model' },
            ],
        }

        expect(describeVerify(outcome)).toBe('passed, 1 of 2 scenario(s) passed, 1 not testable')
        expect(
            describeVerify({
                ...outcome,
                _tag: 'inconclusive',
                items: [
                    { id: 'sc:aaaaaaaa', verdict: 'not-testable', message: 'one' },
                    { id: 'sc:bbbbbbbb', verdict: 'not-testable', message: 'two' },
                ],
            }),
        ).toBe('inconclusive, 0 of 2 scenario(s) passed, 2 not testable')
    })

    it('prints regressions, feeds them to the build and counts them in a step summary', () => {
        const outcome: VerifyOutcome = {
            ...FAILED,
            items: [
                { id: 'sc:aaaaaaaa', verdict: 'pass' },
                { id: 'sc:bbbbbbbb', verdict: 'pass' },
            ],
            orphans: [],
            regressions: [
                { id: 'sc:eeeeeeee', message: 'expected "hi"' },
                { id: 'tests/old.test.ts', message: 'SyntaxError' },
            ],
        }

        expect(verifyResultLines(outcome, PLAN)).toEqual(
            expect.arrayContaining(['[regression] sc:eeeeeeee', '    expected "hi"', '[regression] tests/old.test.ts']),
        )
        expect(verifyFeedback(outcome, PLAN)).toContain(
            '- earlier acceptance test sc:eeeeeeee now fails\n  Observed:\n    expected "hi"',
        )
        expect(verifyFeedback(outcome, PLAN)).toContain(
            '- earlier acceptance test tests/old.test.ts now fails\n  Observed:\n    SyntaxError',
        )
        expect(describeVerify(outcome)).toBe('failed, 2 of 2 scenario(s) passed, 2 regression(s)')
    })

    it('lists retired test files', () => {
        const outcome: VerifyOutcome = { ...FAILED, retired: ['tests/acceptance/old.test.ts'] }

        expect(verifyResultLines(outcome, PLAN)).toEqual(
            expect.arrayContaining(['retired tests:', '- tests/acceptance/old.test.ts']),
        )
    })

    it('describes a step by its outcome and passed scenarios', () => {
        expect(describeVerify(FAILED)).toBe('failed, 1 of 2 scenario(s) passed')
        expect(describeVerify({ _tag: 'skipped', id: 'fix-widget', base: 'b', head: 'h' })).toBe('skipped')
    })
})

describe('loopfab status for verify runs', () => {
    it.effect('lists and shows a recorded verify run', (context) =>
        Effect.gen(function* () {
            const { repository, base, publish } = yield* recordedFixture(context)
            const head = publish({ 'src/app.ts': 'one\n' })

            const result = yield* verifyWork(verifyRequest(repository), runVerify)

            expect(result.outcome._tag).toBe('skipped')

            const list = yield* showStatus(repository, Option.none())

            expect(list).toContain('verify\tfix-widget\tfinished\tskipped')
            expect(yield* showStatus(repository, Option.none(), Option.some('verify'))).toEqual(
                list.filter((line) => line.startsWith('verify\t')),
            )

            const shown = yield* showStatus(repository, Option.some('fix-widget'))
            const start = shown.indexOf('stage: verify') - 1

            expect(shown.slice(start, start + 9)).toEqual([
                'run: fix-widget',
                'stage: verify',
                'status: finished',
                `base: ${base}`,
                `head: ${head}`,
                expect.stringMatching(/^plan: 0 scenario\(s\), digest /),
                'rounds: 0',
                'outcome: skipped',
                'history: git log refs/loopfab/runs/verify/fix-widget',
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it('shows the last round verdicts and the published tests', () => {
        const run = {
            status: 'finished',
            revision: 'r',
            progress: {
                base: 'b',
                head: 'h',
                planDigest: 'd',
                plan: PLAN,
                published: 't',
                rounds: [
                    {
                        head: 'h',
                        outcome: 'failed',
                        items: FAILED._tag === 'failed' ? FAILED.items : [],
                        orphans: [],
                        conformance: { status: 'not-checked', reason: 'agent', findings: [], unanchored: 0 },
                    },
                ],
                outcome: { _tag: 'failed', items: [], orphans: [] },
                repairs: 0,
                junit: new Map(),
            },
        } as unknown as RecordedVerify

        expect(verifyStatusLines('fix-widget', run)).toEqual([
            'run: fix-widget',
            'stage: verify',
            'status: finished',
            'base: b',
            'head: h',
            'plan: 2 scenario(s), digest d',
            'rounds: 1',
            'outcome: failed',
            '[fail] greet / Greet by name / Named greeting (sc:aaaaaaaa)',
            '    expected "Hello, Ada"',
            '    received "Hello"',
            '[pass] greet / Greet by name / Anonymous greeting (sc:bbbbbbbb)',
            'spec conformance not checked',
            'tests: loopfab/verify/fix-widget t',
            'history: git log refs/loopfab/runs/verify/fix-widget',
        ])
    })
})
