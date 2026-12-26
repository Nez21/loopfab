import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { AgentError, Quota, SpecError } from '@loopfab/contracts'
import type { SpecScenario } from '@loopfab/contracts'
import { makeAgentFake, makeRunStateFake } from '@loopfab/contracts/testing'
import { Effect, Option } from 'effect'
import type { TestContext } from 'vitest'

import { DECLARATION, PRESERVED } from '../declaration.ts'
import { RULINGS } from '../dispute.ts'
import { runVerify } from '../index.ts'
import { scenarioToken } from '../plan.ts'

import {
    FETCH_COMMAND,
    SCENARIOS,
    TOKEN,
    junitOf,
    layers,
    repositoryFixture,
    sandboxFixture,
    specLayer,
    withConformance,
    withDependencies,
} from './fixture.ts'
import type { Candidate } from './fixture.ts'

const TEST_FILE = 'tests/greet.test.js'
const named = `greets by name [${TOKEN}]`

describe('verify planning', () => {
    it.effect('skips a work item without a change folder at head', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const vm = sandboxFixture()
            const outcome = yield* runVerify({ ...fixture.input, id: 'other' }).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toEqual({ _tag: 'skipped', id: 'other', base: fixture.base, head: fixture.head })
            expect(vm.events.filter((event) => event._tag === 'Created')).toHaveLength(0)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('skips a change without scenarios', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const vm = sandboxFixture()
            const outcome = yield* runVerify(fixture.input).pipe(
                Effect.provide(
                    layers(
                        vm.sandbox,
                        specLayer(() => Effect.succeed([])),
                    ),
                ),
            )

            expect(outcome._tag).toBe('skipped')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('reports a plan that cannot be read', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const vm = sandboxFixture()
            const outcome = yield* runVerify(fixture.input).pipe(
                Effect.provide(
                    layers(
                        vm.sandbox,
                        specLayer(() => Effect.fail(new SpecError({ detail: 'bad deltas' }))),
                    ),
                ),
            )

            expect(outcome).toMatchObject({ _tag: 'plan-failed', detail: 'bad deltas' })
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})

const writeTests = (fixture: ReturnType<typeof repositoryFixture>, files?: Readonly<Record<string, string>>) =>
    fixture.candidate(fixture.head, files ?? { [TEST_FILE]: 'test\n' })

describe('verify run', () => {
    it.effect('passes a test that fails on base and passes on head, and publishes it on top of head', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture)
            const prompts: string[] = []
            const vm = sandboxFixture({
                candidates: () => candidate,
                tests: (label) => ({
                    exitCode: label === 'base' ? 1 : 0,
                    junit: junitOf({ name: named, ...(label === 'base' && { failure: 'expected hello Ada' }) }),
                }),
            })
            const outcome = yield* runVerify({
                ...fixture.input,
                bindAgent: () =>
                    makeAgentFake((prompt) =>
                        Effect.sync(() => {
                            prompts.push(prompt)
                        }),
                    ),
            }).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toMatchObject({
                _tag: 'passed',
                items: [{ id: TOKEN, verdict: 'pass' }],
                orphans: [],
                tests: { branch: 'loopfab/verify/fixture' },
            })
            expect(prompts).toHaveLength(1)
            expect(prompts[0]).toContain(`[${TOKEN}]`)
            expect(prompts[0]).toContain('THEN it prints hello Ada')
            expect(prompts[0]).toContain(`- [sc:0123abcd] reason\` to \`${DECLARATION}`)
            expect(vm.runs.map((run) => run.label)).toEqual(['base', 'head'])
            expect(vm.runs[0]?.command.env).toMatchObject({
                LOOPFAB_TEST_FILES: TEST_FILE,
                LOOPFAB_JUNIT: '/tmp/loopfab-junit.xml',
            })
            expect(fixture.git('rev-parse', 'loopfab/verify/fixture^')).toBe(fixture.head)
            expect(fixture.git('show', `loopfab/verify/fixture:${TEST_FILE}`)).toBe('test')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('fails when the head run fails the scenario test', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture)
            const vm = sandboxFixture({
                candidates: () => candidate,
                tests: () => ({ exitCode: 1, junit: junitOf({ name: named, failure: 'printed nothing' }) }),
            })
            const outcome = yield* runVerify(fixture.input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toMatchObject({
                _tag: 'failed',
                items: [{ id: TOKEN, verdict: 'fail', message: 'printed nothing' }],
            })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('blocks when the head run writes no JUnit file', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture)
            const vm = sandboxFixture({
                candidates: () => candidate,
                tests: (label) =>
                    label === 'base' ? { exitCode: 1, junit: junitOf({ name: named, failure: 'x' }) } : { exitCode: 2 },
            })
            const outcome = yield* runVerify(fixture.input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toMatchObject({ _tag: 'blocked', detail: 'the tests wrote no JUnit file' })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('rejects a candidate that changes an existing file', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture, { [TEST_FILE]: 'test\n', 'src/app.js': 'cheat\n' })
            const vm = sandboxFixture({ candidates: () => candidate })
            const outcome = yield* runVerify(fixture.input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toMatchObject({ _tag: 'invalid-candidate', path: 'src/app.js' })
            expect(vm.runs).toHaveLength(0)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('asks for a repair when a scenario has no test, then passes', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const first = writeTests(fixture, { 'tests/other.test.js': 'other\n' })
            const second = writeTests(fixture, { 'tests/other.test.js': 'other\n', [TEST_FILE]: 'test\n' })
            const candidates: Candidate[] = [first, second]
            let current = first
            const prompts: string[] = []
            const vm = sandboxFixture({
                candidates: () => current,
                tests: (label) => ({
                    exitCode: label === 'base' ? 1 : 0,
                    junit: junitOf(
                        current === first
                            ? { name: 'unrelated' }
                            : { name: named, ...(label === 'base' && { failure: 'missing' }) },
                    ),
                }),
            })
            const outcome = yield* runVerify({
                ...fixture.input,
                maxRepairs: 1,
                bindAgent: () =>
                    makeAgentFake((prompt) =>
                        Effect.sync(() => {
                            current = candidates[prompts.length] ?? second
                            prompts.push(prompt)
                        }),
                    ),
            }).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toMatchObject({ _tag: 'passed', orphans: [] })
            expect(prompts).toHaveLength(2)
            expect(prompts[1]).toContain(`[${TOKEN}] Named greeting: no test case carries this token`)
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})

const DECLARED = { [DECLARATION]: `- [${TOKEN}] needs a real model\n` }

describe('verify declarations', () => {
    it.effect('marks a declared scenario not testable without starting a test VM', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture, DECLARED)
            const vm = sandboxFixture({ candidates: () => candidate })
            const outcome = yield* runVerify({ ...fixture.input, maxRepairs: 1 }).pipe(
                Effect.provide(layers(vm.sandbox)),
            )

            expect(outcome).toMatchObject({
                _tag: 'inconclusive',
                items: [{ id: TOKEN, verdict: 'not-testable', message: 'needs a real model' }],
            })
            expect(vm.runs).toHaveLength(0)
            expect(vm.events.flatMap((event) => (event._tag === 'Created' ? [event.spec.label] : []))).toStrictEqual([
                'verify-plan',
                'verify-agent',
            ])
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('rejects a declaration naming an unknown scenario', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture, { [DECLARATION]: '- [sc:ffffffff] needs a person\n' })
            const vm = sandboxFixture({ candidates: () => candidate })
            const outcome = yield* runVerify(fixture.input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toMatchObject({ _tag: 'invalid-candidate', path: DECLARATION })
            expect(vm.runs).toHaveLength(0)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('keeps the declaration and publishes no declaration file when frozen tests rerun', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture, DECLARED)
            let turns = 0
            const vm = sandboxFixture({ candidates: () => candidate })
            const input = {
                ...fixture.input,
                bindAgent: () => makeAgentFake(() => Effect.sync(() => void (turns += 1))),
            }

            yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))

            const head = fixture.apply({ 'src/app.js': 'newer\n' })
            const rerun = yield* runVerify({ ...input, head }).pipe(Effect.provide(layers(vm.sandbox)))

            expect(rerun).toMatchObject({
                _tag: 'inconclusive',
                items: [{ id: TOKEN, verdict: 'not-testable', message: 'needs a real model' }],
            })
            expect(turns).toBe(1)
            expect(vm.runs).toHaveLength(0)
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})

describe('verify preserved scenarios', () => {
    it.effect('passes a preserved scenario whose test passes on base and head', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture, {
                [TEST_FILE]: 'test\n',
                [PRESERVED]: `- [${TOKEN}] keeps the greeting\n`,
            })
            const prompts: string[] = []
            const vm = sandboxFixture({
                candidates: () => candidate,
                tests: () => ({ exitCode: 0, junit: junitOf({ name: named }) }),
            })
            const outcome = yield* runVerify({
                ...fixture.input,
                maxRepairs: 1,
                bindAgent: () =>
                    makeAgentFake((prompt) =>
                        Effect.sync(() => {
                            prompts.push(prompt)
                        }),
                    ),
            }).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toMatchObject({
                _tag: 'passed',
                items: [{ id: TOKEN, verdict: 'pass', reason: 'preserved', message: 'keeps the greeting' }],
            })
            expect(prompts).toHaveLength(1)
            expect(prompts[0]).toContain(PRESERVED)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('keeps preserved declarations when frozen tests rerun', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture, {
                [TEST_FILE]: 'test\n',
                [PRESERVED]: `- [${TOKEN}] keeps the greeting\n`,
            })
            let turns = 0
            const vm = sandboxFixture({
                candidates: () => candidate,
                tests: () => ({ exitCode: 0, junit: junitOf({ name: named }) }),
            })
            const input = {
                ...fixture.input,
                bindAgent: () => makeAgentFake(() => Effect.sync(() => void (turns += 1))),
            }

            yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))

            const head = fixture.apply({ 'src/app.js': 'newer\n' })
            const rerun = yield* runVerify({ ...input, head }).pipe(Effect.provide(layers(vm.sandbox)))

            expect(rerun).toMatchObject({
                _tag: 'passed',
                items: [{ id: TOKEN, verdict: 'pass', reason: 'preserved', message: 'keeps the greeting' }],
            })
            expect(turns).toBe(1)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('rejects a scenario declared both preserved and not testable', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture, { ...DECLARED, [PRESERVED]: `- [${TOKEN}] keeps it\n` })
            const vm = sandboxFixture({ candidates: () => candidate })
            const outcome = yield* runVerify(fixture.input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toMatchObject({ _tag: 'invalid-candidate', path: PRESERVED })
            expect(vm.runs).toHaveLength(0)
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})

describe('verify record', () => {
    it.effect('returns the recorded outcome for the same head and reruns frozen tests on a new head', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture)
            let turns = 0
            const vm = sandboxFixture({
                candidates: () => candidate,
                tests: (label) => ({
                    exitCode: label === 'base' ? 1 : 0,
                    junit: junitOf({ name: named, ...(label === 'base' && { failure: 'x' }) }),
                }),
            })
            const input = {
                ...fixture.input,
                bindAgent: () => makeAgentFake(() => Effect.sync(() => void (turns += 1))),
            }
            const first = yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))
            const again = yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(again).toEqual(first)
            expect(vm.runs).toHaveLength(2)

            const head = fixture.apply({ 'src/app.js': 'newer\n' })
            const rerun = yield* runVerify({ ...input, head }).pipe(Effect.provide(layers(vm.sandbox)))

            expect(rerun).toMatchObject({ _tag: 'passed', head, tests: first._tag === 'passed' ? first.tests : {} })
            expect(turns).toBe(1)
            expect(vm.runs.map((run) => run.label)).toEqual(['base', 'head', 'head'])
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})

const QUOTE = 'THEN it prints hello Ada'
const disputeOf = (id: string, quote = QUOTE) =>
    `- [${id}] "${quote}" the test reads stderr, the scenario says prints\n`

const disputeFixture = (context: TestContext, rulings?: (head: string) => Candidate) => {
    const fixture = repositoryFixture(context)
    const first = writeTests(fixture)
    const prompts: string[] = []
    let current: Candidate | undefined = first
    let isPassing = false
    let head = fixture.head
    const vm = sandboxFixture({
        candidates: () => current,
        tests: (label) =>
            label === 'base' || !isPassing
                ? { exitCode: 1, junit: junitOf({ name: named, failure: 'printed nothing' }) }
                : { exitCode: 0, junit: junitOf({ name: named }) },
    })
    const input = {
        ...fixture.input,
        bindAgent: () =>
            makeAgentFake((prompt) =>
                Effect.sync(() => {
                    prompts.push(prompt)

                    if (prompts.length === 2) {
                        current = rulings?.(head)
                    } else if (prompts.length === 3) {
                        isPassing = true
                        current = fixture.candidate(head, { [TEST_FILE]: 'rewritten\n' })
                    }
                }),
            ),
    }

    const moveHead = () => {
        head = fixture.apply({ 'src/app.js': 'newer\n' })

        return head
    }

    return { fixture, vm, input, prompts, moveHead }
}

const ruling = (fixture: ReturnType<typeof repositoryFixture>, text: string) => (head: string) =>
    fixture.candidate(head, { [RULINGS]: text })

describe('verify disputes', () => {
    it.effect('ends plan-disputed without running tests when the ruling finds the scenario ambiguous', (context) =>
        Effect.gen(function* () {
            const setup = disputeFixture(context, (head) =>
                ruling(setup.fixture, `- [${TOKEN}] spec-ambiguous: prints to which stream?\n`)(head),
            )
            const { vm, input, prompts, moveHead } = setup

            yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))
            const head = moveHead()
            const outcome = yield* runVerify({ ...input, head, disputes: disputeOf(TOKEN) }).pipe(
                Effect.provide(layers(vm.sandbox)),
            )

            expect(outcome).toMatchObject({
                _tag: 'plan-disputed',
                disputes: [{ id: TOKEN, ruling: 'spec-ambiguous', reason: 'prints to which stream?' }],
            })
            expect(prompts).toHaveLength(2)
            expect(prompts[1]).toContain(QUOTE)
            expect(prompts[1]).toContain('printed nothing')
            expect(prompts[1]).toContain(RULINGS)
            expect(vm.runs.map((run) => run.label)).toEqual(['base', 'head'])
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('reruns the frozen tests and records the ruling when the code is wrong', (context) =>
        Effect.gen(function* () {
            const { vm, input, prompts, moveHead } = disputeFixture(context)

            yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))
            const head = moveHead()
            const outcome = yield* runVerify({ ...input, head, disputes: disputeOf(TOKEN) }).pipe(
                Effect.provide(layers(vm.sandbox)),
            )

            expect(outcome).toMatchObject({
                _tag: 'failed',
                items: [{ id: TOKEN, verdict: 'fail' }],
                disputes: [{ id: TOKEN, ruling: 'code-wrong', reason: 'no ruling was given' }],
            })
            expect(prompts).toHaveLength(2)
            expect(vm.runs.map((run) => run.label)).toEqual(['base', 'head', 'head'])
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('rewrites a test ruled wrong and checks it on base and head again', (context) =>
        Effect.gen(function* () {
            const setup = disputeFixture(context, (head) =>
                ruling(setup.fixture, `- [${TOKEN}] test-wrong: it reads stderr\n`)(head),
            )
            const { fixture, vm, input, prompts, moveHead } = setup

            yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))
            const head = moveHead()
            const outcome = yield* runVerify({ ...input, head, disputes: disputeOf(TOKEN) }).pipe(
                Effect.provide(layers(vm.sandbox)),
            )

            expect(outcome).toMatchObject({
                _tag: 'passed',
                items: [{ id: TOKEN, verdict: 'pass' }],
                disputes: [{ id: TOKEN, ruling: 'test-wrong', reason: 'it reads stderr' }],
            })
            expect(prompts).toHaveLength(3)
            expect(prompts[2]).toContain('it reads stderr')
            expect(vm.runs.map((run) => run.label)).toEqual(['base', 'head', 'base', 'head'])
            expect(fixture.git('show', `loopfab/verify/fixture:${TEST_FILE}`)).toBe('rewritten')
            expect(fixture.git('rev-parse', 'loopfab/verify/fixture^')).toBe(head)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('rejects a dispute whose quote is not in the scenario without starting a turn', (context) =>
        Effect.gen(function* () {
            const { vm, input, prompts, moveHead } = disputeFixture(context)

            yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))
            const head = moveHead()
            const outcome = yield* runVerify({ ...input, head, disputes: disputeOf(TOKEN, 'THEN it sings') }).pipe(
                Effect.provide(layers(vm.sandbox)),
            )

            expect(outcome).toMatchObject({
                _tag: 'failed',
                disputes: [
                    { id: TOKEN, ruling: 'rejected', reason: 'the quote "THEN it sings" is not in the scenario' },
                ],
            })
            expect(prompts).toHaveLength(1)
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})

const cacheRoot = (context: TestContext) => {
    const root = mkdtempSync(join(tmpdir(), 'loopfab-verify-deps-'))
    context.onTestFinished(() => rmSync(root, { recursive: true, force: true }))

    return root
}

const fetchReplies = (...replies: readonly number[]) => {
    let calls = 0

    return () => {
        const exitCode = replies[Math.min(calls, replies.length - 1)] ?? 0
        calls += 1

        return exitCode === 0 ? { exitCode } : { exitCode, stderr: 'ERR_PNPM_NO_MATURE_MATCHING_VERSION' }
    }
}

const failsOnBase = (label: 'base' | 'head' | 'regression') => ({
    exitCode: label === 'base' ? 1 : 0,
    junit: junitOf({ name: named, ...(label === 'base' && { failure: 'expected hello Ada' }) }),
})

const EARLIER_FILE = 'tests/earlier.test.js'
const EARLIER_TOKEN = 'sc:eeeeeeee'
const earlierCase = `keeps the old greeting [${EARLIER_TOKEN}]`

const withEarlierTests = (context: TestContext) => {
    const fixture = repositoryFixture(context)
    const head = fixture.apply({ [EARLIER_FILE]: 'earlier\n' })
    const candidate = fixture.candidate(head, { [TEST_FILE]: 'test\n' })

    return { fixture, candidate, input: { ...fixture.input, head } }
}

const earlierReply = (
    label: 'base' | 'head' | 'regression',
    earlier: { readonly exitCode: number; readonly junit?: string },
) => (label === 'regression' ? earlier : failsOnBase(label))

const withEarlierFile = (context: TestContext, file: string) => {
    const fixture = repositoryFixture(context)
    const head = fixture.apply({ [file]: 'earlier\n' })
    const candidate = fixture.candidate(head, { [TEST_FILE]: 'test\n' })
    const acceptance = { ...fixture.input.acceptance, paths: [...fixture.input.acceptance.paths, '*.test.js'] }

    return { candidate, input: { ...fixture.input, head, acceptance } }
}

describe('verify regressions', () => {
    it.effect.each([['--config=evil.test.js'], ['tests/greet by name.test.js']])(
        'does not run earlier tests when one is named %j',
        ([file], context) =>
            Effect.gen(function* () {
                const { candidate, input } = withEarlierFile(context, file)
                const vm = sandboxFixture({
                    candidates: () => candidate,
                    tests: (label) => earlierReply(label, { exitCode: 0, junit: junitOf({ name: earlierCase }) }),
                })
                const outcome = yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))

                expect(outcome).toMatchObject({ _tag: 'blocked' })
                expect(outcome).toHaveProperty('detail', expect.stringContaining('regression run: '))
                expect(outcome).toHaveProperty('detail', expect.stringContaining(JSON.stringify(file)))
                expect(vm.runs.map((run) => run.label)).toEqual(['base', 'head'])
            }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('runs an earlier test whose path has brackets', (context) =>
        Effect.gen(function* () {
            const { candidate, input } = withEarlierFile(context, 'tests/[id].test.js')
            const vm = sandboxFixture({
                candidates: () => candidate,
                tests: (label) => earlierReply(label, { exitCode: 0, junit: junitOf({ name: earlierCase }) }),
            })

            expect(yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))).toMatchObject({ _tag: 'passed' })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('a failing scenario still fails when the earlier tests cannot run', (context) =>
        Effect.gen(function* () {
            const { candidate, input } = withEarlierFile(context, '--config=evil.test.js')
            const vm = sandboxFixture({ candidates: () => candidate, tests: () => failsOnBase('base') })

            expect(yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))).toMatchObject({ _tag: 'failed' })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('reruns earlier acceptance tests on head and fails on a regression', (context) =>
        Effect.gen(function* () {
            const { candidate, input } = withEarlierTests(context)
            const vm = sandboxFixture({
                candidates: () => candidate,
                tests: (label) =>
                    earlierReply(label, { exitCode: 1, junit: junitOf({ name: earlierCase, failure: 'said hi' }) }),
            })
            const outcome = yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toMatchObject({
                _tag: 'failed',
                items: [{ id: TOKEN, verdict: 'pass' }],
                regressions: [{ id: EARLIER_TOKEN, message: 'said hi' }],
            })
            expect(vm.runs.map((run) => run.label)).toEqual(['base', 'head', 'regression'])
            expect(vm.runs[2]?.command.env).toMatchObject({ LOOPFAB_TEST_FILES: EARLIER_FILE })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('ignores an earlier test of a scenario in the plan', (context) =>
        Effect.gen(function* () {
            const { candidate, input } = withEarlierTests(context)
            const vm = sandboxFixture({
                candidates: () => candidate,
                tests: (label) => earlierReply(label, { exitCode: 1, junit: junitOf({ name: named, failure: 'old' }) }),
            })
            const outcome = yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toMatchObject({ _tag: 'passed' })
            expect(outcome).not.toHaveProperty('regressions')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('blocks a passing outcome when the earlier tests write no results', (context) =>
        Effect.gen(function* () {
            const { candidate, input } = withEarlierTests(context)
            const vm = sandboxFixture({
                candidates: () => candidate,
                tests: (label) => earlierReply(label, { exitCode: 1 }),
            })
            const outcome = yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toMatchObject({
                _tag: 'blocked',
                detail: 'regression run: the tests wrote no JUnit file',
            })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('reruns earlier tests when frozen tests rerun on a new head', (context) =>
        Effect.gen(function* () {
            const { fixture, candidate, input } = withEarlierTests(context)
            const vm = sandboxFixture({
                candidates: () => candidate,
                tests: (label) => earlierReply(label, { exitCode: 0, junit: junitOf({ name: earlierCase }) }),
            })
            yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))
            const head = fixture.apply({ 'src/app.js': 'newer\n', [EARLIER_FILE]: 'earlier\n' })
            const rerun = yield* runVerify({ ...input, head }).pipe(Effect.provide(layers(vm.sandbox)))

            expect(rerun).toMatchObject({ _tag: 'passed', head })
            expect(vm.runs.map((run) => run.label)).toEqual(['base', 'head', 'regression', 'head', 'regression'])
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})

const LOAD_ERROR = { name: TEST_FILE, failure: 'SyntaxError: no export named greet' }

describe('verify tests that do not load', () => {
    it.effect('reports an earlier test file that does not load as a regression', (context) =>
        Effect.gen(function* () {
            const { candidate, input } = withEarlierTests(context)
            const vm = sandboxFixture({
                candidates: () => candidate,
                tests: (label) =>
                    earlierReply(label, {
                        exitCode: 1,
                        junit: junitOf({ name: EARLIER_FILE, failure: 'SyntaxError: no export named greet' }),
                    }),
            })
            const outcome = yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toMatchObject({
                _tag: 'failed',
                items: [{ id: TOKEN, verdict: 'pass' }],
                regressions: [{ id: EARLIER_FILE, message: 'SyntaxError: no export named greet' }],
            })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('fails a scenario on every rerun in which its frozen test file does not load', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture)
            let isLoading = true
            const vm = sandboxFixture({
                candidates: () => candidate,
                tests: (label) => (isLoading ? failsOnBase(label) : { exitCode: 1, junit: junitOf(LOAD_ERROR) }),
            })
            yield* runVerify(fixture.input).pipe(Effect.provide(layers(vm.sandbox)))
            isLoading = false

            for (const contents of ['broken\n', 'still broken\n']) {
                const head = fixture.apply({ 'src/app.js': contents })
                const rerun = yield* runVerify({ ...fixture.input, head }).pipe(Effect.provide(layers(vm.sandbox)))

                expect(rerun).toMatchObject({
                    _tag: 'failed',
                    items: [
                        {
                            id: TOKEN,
                            verdict: 'fail',
                            message: `${TEST_FILE}: SyntaxError: no export named greet`,
                        },
                    ],
                })
            }
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('keeps a scenario that never had a test case missing on a rerun', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture)
            const vm = sandboxFixture({
                candidates: () => candidate,
                tests: () => ({ exitCode: 1, junit: junitOf(LOAD_ERROR) }),
            })
            yield* runVerify(fixture.input).pipe(Effect.provide(layers(vm.sandbox)))
            const head = fixture.apply({ 'src/app.js': 'newer\n' })
            const rerun = yield* runVerify({ ...fixture.input, head }).pipe(Effect.provide(layers(vm.sandbox)))

            expect(rerun).toMatchObject({ _tag: 'inconclusive', items: [{ id: TOKEN, verdict: 'missing' }] })
            expect(vm.runs.map((run) => run.label)).toEqual(['base', 'head', 'head'])
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})

const publishThenReplan = (context: TestContext) => {
    const fixture = repositoryFixture(context)
    let current = writeTests(fixture)
    let isOutOfQuota = false
    let turns = 0
    const vm = sandboxFixture({ candidates: () => current, tests: failsOnBase })
    const revised = specLayer(() =>
        Effect.succeed(SCENARIOS.map((scenario) => ({ ...scenario, text: `${scenario.text}\n- AND it exits 0` }))),
    )
    const input = {
        ...fixture.input,
        bindAgent: () =>
            makeAgentFake(() =>
                Effect.suspend(() => {
                    turns += 1

                    return isOutOfQuota ? Effect.fail(new Quota()) : Effect.void
                }),
            ),
    }

    return {
        fixture,
        first: runVerify(input).pipe(Effect.provide(layers(vm.sandbox))),
        replan: (head: string, hasQuota = true) =>
            Effect.suspend(() => {
                isOutOfQuota = !hasQuota
                current = fixture.candidate(head, { [TEST_FILE]: 'revised\n' })

                return runVerify({ ...input, head }).pipe(Effect.provide(layers(vm.sandbox, revised)))
            }),
        turns: () => turns,
    }
}

describe('verify after a new plan', () => {
    it.effect('moves its branch to the new tests after a quota pause', (context) =>
        Effect.gen(function* () {
            const { fixture, first, replan } = publishThenReplan(context)
            yield* first
            const head = fixture.apply({ 'src/app.js': 'clarified\n' })

            expect(yield* replan(head, false)).toMatchObject({ _tag: 'quota' })
            expect(yield* replan(head)).toMatchObject({ _tag: 'passed' })
            expect(fixture.git('show', `loopfab/verify/fixture:${TEST_FILE}`)).toBe('revised')
            expect(fixture.git('rev-parse', 'loopfab/verify/fixture^')).toBe(head)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('does not reuse tests that ended in a branch conflict', (context) =>
        Effect.gen(function* () {
            const { fixture, first, replan, turns } = publishThenReplan(context)
            yield* first
            fixture.git('update-ref', 'refs/heads/loopfab/verify/fixture', fixture.base)

            expect(yield* replan(fixture.apply({ 'src/app.js': 'clarified\n' }))).toMatchObject({
                _tag: 'branch-conflict',
            })
            expect(yield* replan(fixture.apply({ 'src/app.js': 'later\n' }))).toMatchObject({
                _tag: 'branch-conflict',
            })
            expect(turns()).toBe(3)
            expect(fixture.git('rev-parse', 'loopfab/verify/fixture')).toBe(fixture.base)
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})

describe('verify agent mounts', () => {
    it.effect('reach the agent but not the dependency and acceptance VMs', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture)
            const vm = sandboxFixture({ candidates: () => candidate, tests: failsOnBase, fetch: fetchReplies(0) })
            const input = withDependencies(fixture.input, cacheRoot(context))
            yield* runVerify({ ...input, agentMounts: [{ host: input.repository, guest: '/skills' }] }).pipe(
                Effect.provide(layers(vm.sandbox)),
            )
            const holding = vm.events.flatMap((event) =>
                event._tag === 'Created' && event.spec.mounts.some((mount) => mount.guest === '/skills')
                    ? [event.spec.label]
                    : [],
            )

            expect(new Set(holding)).toEqual(new Set([input.agentVm.label]))
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})

describe('verify dependencies', () => {
    it.effect('gives each run the delta of its own tree and keeps it offline', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture)
            const vm = sandboxFixture({ candidates: () => candidate, tests: failsOnBase, fetch: fetchReplies(0) })
            const outcome = yield* runVerify(withDependencies(fixture.input, cacheRoot(context))).pipe(
                Effect.provide(layers(vm.sandbox)),
            )

            expect(outcome._tag).toBe('passed')
            const runLabels = new Set(['dependencies', 'verify-base', 'verify-head'])
            const created = vm.events.flatMap((event) =>
                event._tag === 'Created' && runLabels.has(event.spec.label) ? [event.spec] : [],
            )
            expect(created.map((spec) => spec.label)).toEqual([
                'dependencies',
                'verify-base',
                'dependencies',
                'verify-head',
            ])

            for (const spec of created) {
                if (spec.label === 'dependencies') {
                    continue
                }

                expect(spec.mounts.map((mount) => mount.guest)).toContain('/loopfab-dependencies')
                expect(spec.allow ?? []).toEqual([])
            }
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('blocks with the fetch output when the head tree does not fetch', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture)
            const vm = sandboxFixture({ candidates: () => candidate, tests: failsOnBase, fetch: fetchReplies(0, 1) })
            const outcome = yield* runVerify(withDependencies(fixture.input, cacheRoot(context))).pipe(
                Effect.provide(layers(vm.sandbox)),
            )

            expect(outcome).toMatchObject({ _tag: 'blocked', items: [{ id: TOKEN, verdict: 'blocked' }] })
            expect(outcome._tag === 'blocked' && outcome.detail).toContain(`\`${FETCH_COMMAND}\` exited 1`)
            expect(outcome._tag === 'blocked' && outcome.detail).toContain('ERR_PNPM_NO_MATURE_MATCHING_VERSION')
            expect(vm.runs.map((run) => run.label)).toEqual(['base'])
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('treats a base tree that does not fetch as an unusable base', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const candidate = writeTests(fixture)
            const vm = sandboxFixture({ candidates: () => candidate, tests: failsOnBase, fetch: fetchReplies(1, 0) })
            const outcome = yield* runVerify(withDependencies(fixture.input, cacheRoot(context))).pipe(
                Effect.provide(layers(vm.sandbox)),
            )

            expect(outcome).toMatchObject({
                _tag: 'inconclusive',
                items: [{ id: TOKEN, verdict: 'inconclusive', reason: 'base-unusable' }],
            })
            expect(vm.runs.map((run) => run.label)).toEqual(['head'])
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})

const reportOf = (...findings: readonly Readonly<Record<string, string>>[]) => JSON.stringify({ findings })
const finding = (severity: string) => ({
    dimension: 'correctness',
    severity,
    requirement: 'Greet by name',
    message: 'greets everyone the same way',
    path: 'src/app.js',
    code: 'new',
})

const conformanceFixture = (
    context: TestContext,
    report: () => string | void,
    agent: (label: string, prompt: string) => Effect.Effect<void, Quota | AgentError> = () => Effect.void,
) => {
    const fixture = repositoryFixture(context)
    const candidate = writeTests(fixture)
    const labels: string[] = []
    const vm = sandboxFixture({
        candidates: () => candidate,
        conformance: report,
        tests: (label) => ({
            exitCode: label === 'base' ? 1 : 0,
            junit: junitOf({ name: named, ...(label === 'base' && { failure: 'x' }) }),
        }),
    })
    const input = {
        ...withConformance(fixture.input),
        bindAgent: (machine: { readonly name: string }) =>
            makeAgentFake((prompt) => {
                const label = machine.name.replace(/-[^-]+$/u, '')
                labels.push(label)

                return agent(label, prompt)
            }),
    }

    return { fixture, vm, input, labels }
}

describe('verify conformance', () => {
    it.effect('defines the severities in the conformance prompt', (context) =>
        Effect.gen(function* () {
            const prompts: string[] = []
            const { vm, input } = conformanceFixture(
                context,
                () => reportOf(),
                (label, prompt) =>
                    Effect.sync(() => {
                        if (label === 'verify-conformance') {
                            prompts.push(prompt)
                        }
                    }),
            )

            yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(prompts).toHaveLength(1)
            expect(prompts[0]).toContain('- "critical": a behaviour the change describes is broken')
            expect(prompts[0]).toContain('- "low": naming, clarity or style.')
            expect(prompts[0]).toContain('A finding about input the change does not describe is "medium" at most.')
            expect(prompts[0]).toContain('When unsure between two levels, use the lower one.')
            expect(prompts[0]).toContain('verify writes, rewrites and retires the files matching tests/**')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('fails verify on a high conformance finding anchored in the code', (context) =>
        Effect.gen(function* () {
            const { vm, input, labels } = conformanceFixture(context, () => reportOf(finding('high')))
            const outcome = yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toMatchObject({
                _tag: 'failed',
                items: [{ id: TOKEN, verdict: 'pass' }],
                conformance: {
                    status: 'checked',
                    findings: [{ severity: 'high', path: 'src/app.js', startLine: 1, endLine: 1 }],
                    unanchored: 0,
                },
            })
            expect(labels.at(-1)).toBe('verify-conformance')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('reports a low finding without changing the outcome', (context) =>
        Effect.gen(function* () {
            const { vm, input } = conformanceFixture(context, () => reportOf(finding('low')))
            const outcome = yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toMatchObject({ _tag: 'passed', conformance: { findings: [{ severity: 'low' }] } })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('records a missing report as not checked', (context) =>
        Effect.gen(function* () {
            const { vm, input } = conformanceFixture(context, () => {})
            const outcome = yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toMatchObject({
                _tag: 'passed',
                conformance: { status: 'not-checked', reason: 'report', findings: [] },
            })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('records a failed conformance turn as not checked', (context) =>
        Effect.gen(function* () {
            const { vm, input } = conformanceFixture(
                context,
                () => reportOf(finding('high')),
                (label) =>
                    label === 'verify-conformance'
                        ? Effect.fail(new AgentError({ reason: 'turn-failed', exitCode: 1 }))
                        : Effect.void,
            )
            const outcome = yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome).toMatchObject({ _tag: 'passed', conformance: { status: 'not-checked', reason: 'agent' } })
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('starts no conformance turn without a change folder at head', (context) =>
        Effect.gen(function* () {
            const { vm, input, labels } = conformanceFixture(context, () => reportOf(finding('high')))
            const outcome = yield* runVerify({
                ...input,
                conformance: Option.some({ directory: 'specs/other', prompt: 'Compare' }),
            }).pipe(Effect.provide(layers(vm.sandbox)))

            expect(outcome._tag).toBe('passed')
            expect(outcome).not.toHaveProperty('conformance')
            expect(labels).not.toContain('verify-conformance')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('pauses on quota and checks conformance again when the frozen tests rerun', (context) =>
        Effect.gen(function* () {
            let isQuota = true
            const { vm, input, labels } = conformanceFixture(
                context,
                () => reportOf(finding('medium')),
                (label) => (label === 'verify-conformance' && isQuota ? Effect.fail(new Quota()) : Effect.void),
            )
            const paused = yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(paused._tag).toBe('quota')

            isQuota = false
            const resumed = yield* runVerify(input).pipe(Effect.provide(layers(vm.sandbox)))

            expect(resumed).toMatchObject({ _tag: 'passed', conformance: { findings: [{ severity: 'medium' }] } })
            expect(labels.filter((label) => label === 'verify-agent')).toHaveLength(1)
            expect(vm.runs.map((run) => run.label)).toEqual(['base', 'head', 'head'])
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})

const REMOVED: SpecScenario = {
    capability: 'cli/greet',
    requirement: 'Greet loudly',
    scenario: 'Shouted greeting',
    operation: 'removed',
    text: '- WHEN greet is run with --loud\n- THEN it prints HELLO',
}
const REMOVED_TOKEN = scenarioToken(REMOVED)
const RETIRED_FILE = 'tests/loud.test.js'

const withRetiredTests = (context: TestContext, format?: string) => {
    const fixture = repositoryFixture(context, format)
    const head = fixture.apply({ [RETIRED_FILE]: `it('shouts [${REMOVED_TOKEN}]')\n` })

    return { fixture, head, input: { ...fixture.input, head } }
}

describe('verify retired tests', () => {
    it.effect('leaves out a test file of a removed scenario and names it in the prompt', (context) =>
        Effect.gen(function* () {
            const { fixture, head, input } = withRetiredTests(context)
            const candidate = fixture.candidate(head, { [TEST_FILE]: 'test\n' })
            const prompts: string[] = []
            const vm = sandboxFixture({ candidates: () => candidate, tests: failsOnBase })
            const outcome = yield* runVerify({
                ...input,
                bindAgent: () =>
                    makeAgentFake((prompt) =>
                        Effect.sync(() => {
                            prompts.push(prompt)
                        }),
                    ),
            }).pipe(
                Effect.provide(
                    layers(
                        vm.sandbox,
                        specLayer(() => Effect.succeed([...SCENARIOS, REMOVED])),
                    ),
                ),
            )

            expect(outcome).toMatchObject({
                _tag: 'passed',
                items: [{ id: TOKEN, verdict: 'pass' }],
                retired: [RETIRED_FILE],
            })
            expect(prompts[0]).toContain(`- ${RETIRED_FILE}`)
            expect(vm.runs.map((run) => run.label)).toEqual(['base', 'head'])
            expect(fixture.git('ls-tree', '--name-only', '-r', 'loopfab/verify/fixture')).not.toContain(RETIRED_FILE)
            expect(fixture.git('show', `loopfab/verify/fixture:${TEST_FILE}`)).toBe('test')
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('retires the earlier test of a modified scenario and runs its new test', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const head = fixture.apply({ [RETIRED_FILE]: `it('refuses [${TOKEN}]')\n` })
            const candidate = fixture.candidate(head, { [TEST_FILE]: 'test\n' })
            const vm = sandboxFixture({ candidates: () => candidate, tests: failsOnBase })
            const modified = SCENARIOS.map((entry) => ({ ...entry, operation: 'modified' as const }))
            const outcome = yield* runVerify({ ...fixture.input, head }).pipe(
                Effect.provide(
                    layers(
                        vm.sandbox,
                        specLayer(() => Effect.succeed(modified)),
                    ),
                ),
            )

            expect(outcome).toMatchObject({
                _tag: 'passed',
                items: [{ id: TOKEN, verdict: 'pass' }],
                retired: [RETIRED_FILE],
            })
            expect(fixture.git('ls-tree', '--name-only', '-r', 'loopfab/verify/fixture')).not.toContain(RETIRED_FILE)
        }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect.each(['sha1', 'sha256'])(
        'publishes head without retired files when the change only removes scenarios in a %s repository',
        (format, context) =>
            Effect.gen(function* () {
                const { fixture, head, input } = withRetiredTests(context, format)
                const vm = sandboxFixture({ tests: failsOnBase })
                const outcome = yield* runVerify(input).pipe(
                    Effect.provide(
                        layers(
                            vm.sandbox,
                            specLayer(() => Effect.succeed([REMOVED])),
                        ),
                    ),
                )

                expect(outcome).toMatchObject({ _tag: 'passed', items: [], retired: [RETIRED_FILE] })
                expect(vm.runs).toEqual([])
                expect(fixture.git('rev-parse', 'loopfab/verify/fixture^')).toBe(head)
                expect(fixture.git('ls-tree', '--name-only', '-r', 'loopfab/verify/fixture')).not.toContain(
                    RETIRED_FILE,
                )
            }).pipe(Effect.provide(makeRunStateFake())),
    )

    it.effect('skips a change that removes a scenario no test names', (context) =>
        Effect.gen(function* () {
            const fixture = repositoryFixture(context)
            const vm = sandboxFixture({ tests: failsOnBase })
            const outcome = yield* runVerify(fixture.input).pipe(
                Effect.provide(
                    layers(
                        vm.sandbox,
                        specLayer(() => Effect.succeed([REMOVED])),
                    ),
                ),
            )

            expect(outcome).toMatchObject({ _tag: 'skipped' })
        }).pipe(Effect.provide(makeRunStateFake())),
    )
})
