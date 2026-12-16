import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { SpecError } from '@loopfab/contracts'
import { makeAgentFake, makeRunStateFake } from '@loopfab/contracts/testing'
import { Effect } from 'effect'
import type { TestContext } from 'vitest'

import { DECLARATION } from '../declaration.ts'
import { runVerify } from '../index.ts'

import {
    FETCH_COMMAND,
    TOKEN,
    junitOf,
    layers,
    repositoryFixture,
    sandboxFixture,
    specLayer,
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
                bindAgent: () => makeAgentFake(() => Effect.sync(() => (turns += 1))),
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
                bindAgent: () => makeAgentFake(() => Effect.sync(() => (turns += 1))),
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

const failsOnBase = (label: 'base' | 'head') => ({
    exitCode: label === 'base' ? 1 : 0,
    junit: junitOf({ name: named, ...(label === 'base' && { failure: 'expected hello Ada' }) }),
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
