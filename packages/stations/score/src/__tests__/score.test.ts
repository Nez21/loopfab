import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { AgentError, Quota } from '@loopfab/contracts'
import type { TurnReport } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Effect } from 'effect'
import type { TestContext } from 'vitest'

import { scoreChange } from '../index.ts'
import type { ScoreInput } from '../index.ts'

const INPUT = '/tmp/loopfab-score-input'
const SCORED = JSON.stringify({ label: 'minimal', reason: 'Only the widget changed.' })

const repositoryFixture = (context: TestContext, change = 'fixed\n') => {
    const repository = mkdtempSync(join(tmpdir(), 'loopfab-score-test-'))
    context.onTestFinished(() => rmSync(repository, { force: true, recursive: true }))
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim()
    git('init', '--quiet', '--initial-branch=main', '--template=')
    git('config', 'user.name', 'Fixture')
    git('config', 'user.email', 'fixture@example.test')
    git('config', 'commit.gpgSign', 'false')
    writeFileSync(join(repository, 'widget.txt'), 'broken\n')
    git('add', '--all')
    git('commit', '--quiet', '-m', 'base')
    const base = git('rev-parse', 'HEAD')
    mkdirSync(join(repository, 'openspec/changes/fix-widget'), { recursive: true })
    writeFileSync(join(repository, 'openspec/changes/fix-widget/proposal.md'), 'Fix it\n')
    writeFileSync(join(repository, 'widget.txt'), change)
    git('add', '--all')
    git('commit', '--quiet', '-m', 'build')

    return { git, repository, base, head: git('rev-parse', 'HEAD') }
}

const fixture = (
    context: TestContext,
    options: {
        readonly report?: string
        readonly turn?: Effect.Effect<TurnReport | void, Quota | AgentError>
        readonly failCreate?: string
        readonly change?: string
    } = {},
) => {
    const { git, repository, base, head } = repositoryFixture(context, options.change)
    const fake = makeSandboxFake({
        scripts: ['true', 'rm', 'sh'].map((name) => ({ argv: [name], reply: {} })),
        files: options.report === undefined ? {} : { '/tmp/loopfab-score.json': options.report },
        ...(options.failCreate !== undefined && { failCreate: options.failCreate }),
    })
    const created = () => fake.events.flatMap((event) => (event._tag === 'Created' ? [event.spec] : []))
    const turns: { readonly prompt: string; readonly files: ReadonlyMap<string, string> }[] = []

    const input: ScoreInput = {
        repository,
        base,
        head,
        rubric: 'Judge whether the change stays in scope.\n',
        labels: [{ value: 'minimal', description: 'Every changed line serves the issue' }, { value: 'scattered' }],
        agentVm: { label: 'agent', image: `fixture@sha256:${'0'.repeat(64)}` },
        bindAgent: () =>
            makeAgentFake((prompt) =>
                Effect.suspend(() => {
                    const mounts = created().at(-1)?.mounts ?? []
                    const inputs = mounts.find(({ guest }) => guest === INPUT)?.host ?? ''
                    const files = readdirSync(inputs, { recursive: true, withFileTypes: true })
                        .filter((entry) => entry.isFile())
                        .map((entry) => join(entry.parentPath, entry.name))
                        .map((path) => [path.slice(inputs.length + 1), readFileSync(path, 'utf8')] as const)
                    turns.push({ prompt, files: new Map(files) })

                    return options.turn ?? Effect.void
                }),
            ),
    }

    return { git, input, created, turns, layer: fake.layer }
}

describe('scoreChange', () => {
    it.effect('gives the judge the rubric, the labels and the change, and leaves the repository alone', (context) => {
        const { git, input, created, turns, layer } = fixture(context, { report: SCORED })
        const before = git('for-each-ref')

        return Effect.gen(function* () {
            expect(yield* scoreChange(input)).toEqual({
                _tag: 'scored',
                label: 'minimal',
                reason: 'Only the widget changed.',
            })
            const [turn] = turns

            expect(turn?.prompt).toContain('Judge whether the change stays in scope.')
            expect(turn?.prompt).toContain('- "minimal": Every changed line serves the issue\n- "scattered"\n')
            expect(turn?.prompt).not.toMatch(/transcript|issue\.md|first-prompt|spec change|passing/)
            expect(turn?.files.get('diff.patch')).toContain('+fixed')
            expect(turn?.files.get('files.json')).toContain('widget.txt')
            expect(turn?.files.size).toBe(2)
            expect(created()).toMatchObject([{ label: 'score', mounts: [{ guest: '/work' }, { guest: INPUT }] }])
            expect(git('for-each-ref')).toBe(before)
            expect(git('status', '--short')).toBe('')
        }).pipe(Effect.provide(layer))
    })

    it.effect('names the issue, the first prompt and the spec folder', (context) => {
        const { input, turns, layer } = fixture(context, { report: SCORED })

        return Effect.gen(function* () {
            yield* scoreChange({
                ...input,
                issue: 'Fix the widget.',
                firstPrompt: 'Implement this issue',
                specDirectory: 'openspec/changes/fix-widget',
            })

            expect(turns[0]?.prompt).toContain(`${INPUT}/issue.md`)
            expect(turns[0]?.prompt).toContain(`${INPUT}/first-prompt.md`)
            expect(turns[0]?.prompt).toContain('/work/openspec/changes/fix-widget')
            expect(turns[0]?.files.get('issue.md')).toBe('Fix the widget.')
            expect(turns[0]?.files.get('first-prompt.md')).toBe('Implement this issue')
        }).pipe(Effect.provide(layer))
    })

    it.effect('gives the turns of a stage in order', (context) => {
        const { input, turns, layer } = fixture(context, { report: SCORED })

        return Effect.gen(function* () {
            yield* scoreChange({ ...input, turns: { stage: 'build', transcripts: ['first', 'second'] } })

            expect(turns[0]?.prompt).toContain('what the agent did in the build stage')
            expect(turns[0]?.prompt).toContain('0001.jsonl, 0002.jsonl')
            expect(turns[0]?.files.get('transcripts/0001.jsonl')).toBe('first')
            expect(turns[0]?.files.get('transcripts/0002.jsonl')).toBe('second')
        }).pipe(Effect.provide(layer))
    })

    it.effect('gives only the file list of a diff over 1 MiB', (context) => {
        const { input, turns, layer } = fixture(context, { report: SCORED, change: 'x'.repeat(1024 * 1024 + 1) })

        return Effect.gen(function* () {
            yield* scoreChange(input)

            expect(turns[0]?.prompt).toContain('The diff is too large to include')
            expect(turns[0]?.files.get('diff.patch')).toBe('')
            expect(turns[0]?.files.get('files.json')).toContain('widget.txt')
        }).pipe(Effect.provide(layer))
    })

    it.effect('runs each rubric in its own VM', (context) => {
        const { input, created, turns, layer } = fixture(context, { report: SCORED })

        return Effect.gen(function* () {
            yield* scoreChange(input)
            yield* scoreChange({ ...input, rubric: 'Judge the tests.' })

            expect(created()).toHaveLength(2)
            expect(turns[1]?.prompt).toContain('Judge the tests.')
            expect(turns[1]?.prompt).not.toContain('stays in scope')
        }).pipe(Effect.provide(layer))
    })

    it.effect.each([
        ['no report', undefined],
        ['an unknown label', JSON.stringify({ label: 'perfect', reason: 'Good.' })],
        ['a blank reason', JSON.stringify({ label: 'minimal', reason: '  ' })],
        ['a reason that is too long', JSON.stringify({ label: 'minimal', reason: 'x'.repeat(4001) })],
        ['an extra field', JSON.stringify({ label: 'minimal', reason: 'Good.', score: 1 })],
    ] as const)('does not score %s', ([, report], context) => {
        const { input, layer } = fixture(context, report === undefined ? {} : { report })

        return Effect.gen(function* () {
            expect(yield* scoreChange(input)).toEqual({ _tag: 'not-scored', reason: 'report' })
        }).pipe(Effect.provide(layer))
    })

    it.effect('tells a failed turn from quota', (context) => {
        const failed = fixture(context, { report: SCORED, turn: Effect.fail(new AgentError({ reason: 'network' })) })
        const quota = fixture(context, { report: SCORED, turn: Effect.fail(new Quota()) })

        return Effect.gen(function* () {
            expect(yield* scoreChange(failed.input).pipe(Effect.provide(failed.layer))).toEqual({
                _tag: 'not-scored',
                reason: 'agent',
            })
            expect(yield* scoreChange(quota.input).pipe(Effect.provide(quota.layer))).toEqual({ _tag: 'quota' })
        })
    })

    it.effect('fails when the VM cannot start', (context) => {
        const { input, turns, layer } = fixture(context, { failCreate: 'no KVM' })

        return Effect.gen(function* () {
            expect(yield* Effect.flip(scoreChange(input))).toMatchObject({ _tag: 'StageFailure', phase: 'check' })
            expect(turns).toEqual([])
        }).pipe(Effect.provide(layer))
    })
})
