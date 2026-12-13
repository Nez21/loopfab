import { describe, expect, it } from '@effect/vitest'
import { EventReporter } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
import { makeAgentFake, makeRunStateFake } from '@loopfab/contracts/testing'
import { Deferred, Effect, Fiber, Layer, Option } from 'effect'

import { JUDGE_FILE, LEAD_FILE, REPORT_FILE, loadReviewRun, runReview } from '../index.ts'
import type { ReviewRun } from '../index.ts'

import { lines } from './fixture.ts'
import { LED, stationFixture } from './station-fixture.ts'
import type { Reply } from './station-fixture.ts'

const finding = (path: string, code: string, extra: Record<string, unknown> = {}) => ({
    path,
    code,
    severity: 'high',
    category: 'bug',
    confidence: 'high',
    message: `problem in ${path}`,
    ...extra,
})

const report = (...findings: unknown[]): Reply => ({ report: { findings } })

const statusOf = (run: ReviewRun) => [run.status, run.outcome._tag]

const FOUR_FILES = {
    'src/a.ts': 'const a = 1\n',
    'src/b.ts': 'const b = 2\n',
    'lib/c.ts': 'const c = 3\n',
    'lib/d.ts': 'const d = 4\n',
}

describe('review station', () => {
    it.effect('reviews a small change in one group without a grouping turn', (context) => {
        const { commit, reviewInput, sandbox, turns } = stationFixture(context, {
            reply: () => report(finding('src/app.ts', 'const value = undefined.x')),
        })
        const head = commit({ 'src/app.ts': 'const ok = 1\nconst value = undefined.x\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head))

            expect(turns.map((turn) => turn.label)).toEqual(['review-g1-r1'])
            expect(outcome).toMatchObject({
                _tag: 'findings',
                grouping: 'fixed',
                unanchored: 0,
                findings: [{ path: 'src/app.ts', startLine: 2, endLine: 2, severity: 'high' }],
            })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect.each([
        { reply: report(), result: 'clean', group: 'reviewed', turn: 'succeeded' },
        { reply: 'none' as const, result: 'incomplete', group: 'incomplete', turn: 'succeeded' },
        { reply: 'quota' as const, result: 'quota', group: 'quota', turn: 'quota' },
    ])('reports group and turn boundaries for $result', ({ reply, result, group, turn }, context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, { reply: () => reply })
        const head = commit({ 'src/app.ts': 'one\n' })
        const events: RunEvent[] = []

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head))
            expect(outcome._tag).toBe(result)
            expect(events.findLast(({ type }) => type === 'run.state.saved')).toEqual({
                type: 'run.state.saved',
                data: {
                    ref: 'refs/loopfab/runs/review/fix-widget',
                    revision: expect.any(String),
                    status: result === 'quota' ? 'paused' : 'finished',
                },
            })
            expect(events.filter(({ type }) => type !== 'run.state.saved')).toEqual([
                { type: 'review.group.started', data: { name: 'group-1' } },
                { type: 'turn.started', data: {} },
                { type: 'turn.ended', data: { outcome: turn } },
                { type: 'review.group.ended', data: { name: 'group-1', outcome: group } },
            ])
        }).pipe(
            Effect.provide(Layer.merge(sandbox, makeRunStateFake())),
            Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
        )
    })

    it.effect('gives each round read-only mounts of the head and its input', (context) => {
        const { commit, reviewInput, sandbox, turns } = stationFixture(context, {
            base: { '.loopfab/review/rules/errors.md': "---\npaths: ['src/**']\n---\nErrors carry context.\n" },
            reply: () => report(),
        })
        const head = commit({ 'src/app.ts': 'one\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head))
            const [turn] = turns

            expect(outcome._tag).toBe('clean')
            expect(turn?.mounts.map((mount) => mount.guest)).toEqual(['/work', '/tmp/loopfab-review-input'])
            expect(turn?.inputs['rules/errors.md']).toBe('Errors carry context.')
            expect(turn?.inputs['confirmed.json']).toBe('[]')
            expect(turn?.inputs['diff.patch']).toContain('+one')
            expect(turn?.prompt).toContain('- src/app.ts')
            expect(turn?.prompt).toContain('errors.md')
            expect(turn?.prompt).toContain(REPORT_FILE)
            expect(turn?.prompt).toContain('changes or deletes existing tests')
            expect(turn?.prompt).toContain('the change introduced it')
            expect(turn?.prompt).toContain('only when a review rule requires the fix')
            expect(turn?.prompt).toContain('"rule"')
            expect(turn?.prompt).not.toContain('confirmed.json')
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('drops findings it cannot anchor to a changed line of the group', (context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, {
            base: { 'src/app.ts': 'kept\n', 'other.ts': 'other\n' },
            reply: () =>
                report(
                    finding('src/app.ts', 'not in the file'),
                    finding('src/app.ts', 'kept'),
                    finding('other.ts', 'other'),
                    finding('src/app.ts', '  \nadded  \n\n'),
                ),
        })
        const head = commit({ 'src/app.ts': 'kept\nadded\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head))

            expect(outcome).toMatchObject({
                _tag: 'findings',
                unanchored: 3,
                findings: [{ code: '  \nadded  \n\n', startLine: 2, endLine: 2 }],
            })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('anchors a quote that leaves out the indentation', (context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, {
            reply: () => report(finding('src/app.ts', 'if (ready) {\n    run()\n}')),
        })
        const head = commit({ 'src/app.ts': 'function start() {\n    if (ready) {\n        run()\n    }\n}\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head))

            expect(outcome).toMatchObject({ unanchored: 0, findings: [{ startLine: 2, endLine: 4 }] })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('stops a group early and drops repeated findings', (context) => {
        const { commit, reviewInput, sandbox, turns } = stationFixture(context, {
            reply: (_turn, index) =>
                index === 0
                    ? report(finding('src/app.ts', 'one'), finding('src/app.ts', 'one\ntwo', { message: 'again' }))
                    : report(finding('src/app.ts', 'one')),
        })
        const head = commit({ 'src/app.ts': 'one\ntwo\nthree\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { rounds: 3 }))

            expect(turns.map((turn) => turn.label)).toEqual(['review-g1-r1', 'review-g1-r2'])
            expect(JSON.parse(turns[1]?.inputs['confirmed.json'] ?? '')).toHaveLength(1)
            expect(turns[1]?.prompt).toContain('confirmed.json')
            expect(outcome.findings.map((kept) => kept.message)).toEqual(['problem in src/app.ts'])
            expect(outcome.groups[0]?.rounds.map((round) => round.findings.length)).toEqual([1, 0])
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect.each([
        { $name: 'a missing report', reply: 'none' as const, reason: 'report' },
        { $name: 'an invalid report', reply: { raw: '{"findings": [{"path": "x"}]}' }, reason: 'report' },
        { $name: 'an extra report field', reply: { report: { findings: [], note: 'x' } }, reason: 'report' },
        { $name: 'a failed turn', reply: 'agent-error' as const, reason: 'agent' },
    ])('marks a group incomplete after $name and keeps earlier findings', ({ reply, reason }, context) => {
        const { commit, reviewInput, sandbox, turns } = stationFixture(context, {
            reply: (_turn, index) => (index === 0 ? report(finding('src/app.ts', 'one')) : reply),
        })
        const head = commit({ 'src/app.ts': 'one\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { rounds: 3 }))

            expect(turns).toHaveLength(2)
            expect(outcome).toMatchObject({
                _tag: 'incomplete',
                incompleteGroups: [1],
                findings: [{ path: 'src/app.ts' }],
            })
            expect(outcome.groups[0]?.rounds[1]).toMatchObject({ status: 'incomplete', reason })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('ends clean without a VM when no file is reviewed', (context) => {
        const { commit, reviewInput, sandbox, turns, events } = stationFixture(context, { reply: () => report() })
        const head = commit({ '.env': 'TOKEN=x\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head))

            expect(outcome).toMatchObject({ _tag: 'clean', grouping: 'none', groups: [] })
            expect(turns).toEqual([])
            expect(events).toEqual([])
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect.each([
        { $name: 'an invalid id', overrides: { id: '../x' }, operation: 'validate-id' },
        { $name: 'zero rounds', overrides: { rounds: 0 }, operation: 'validate-rounds' },
    ])('refuses $name', ({ overrides, operation }, context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, { reply: () => report() })
        const head = commit({ 'src/app.ts': 'one\n' })

        return Effect.gen(function* () {
            const failure = yield* runReview(reviewInput(head, overrides)).pipe(Effect.flip)

            expect(failure).toMatchObject({ _tag: 'StageFailure', phase: 'input', operation })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('fails when a review VM cannot start', (context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, { reply: () => report(), unavailable: true })
        const head = commit({ 'src/app.ts': 'one\n' })

        return Effect.gen(function* () {
            const failure = yield* runReview(reviewInput(head)).pipe(Effect.flip)

            expect(failure).toMatchObject({ _tag: 'StageFailure', phase: 'check', operation: 'create-review-vm' })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })
})

const sharded = (...shards: (readonly string[])[]): Reply => ({
    report: { shards: shards.map((files, index) => ({ files, brief: `brief ${index + 1}` })) },
})

describe('finding scope', () => {
    const RULE = {
        '.loopfab/review/rules/errors.md': "---\npaths: ['src/**']\n---\nErrors carry context.\nNames are short.\n",
    }

    it.effect('keeps confidence and checked rule citations and drops uncited style findings', (context) => {
        const { commit, reviewInput, sandbox, turns } = stationFixture(context, {
            base: RULE,
            reply: () =>
                report(
                    finding('src/app.ts', 'one', {
                        category: 'style',
                        confidence: 'medium',
                        rule: { id: 'errors', quote: '  Errors carry context.  ' },
                    }),
                    finding('src/app.ts', 'two', { rule: { id: 'other', quote: 'Errors carry context.' } }),
                    finding('src/app.ts', 'three', { rule: { id: 'errors', quote: 'Not in the rule.' } }),
                    finding('src/app.ts', 'one', { category: 'style', message: 'uncited' }),
                    finding('src/app.ts', 'two', {
                        category: 'documentation',
                        rule: { id: 'errors', quote: 'Not in the rule.' },
                    }),
                ),
        })
        const head = commit({ 'src/app.ts': 'one\ntwo\nthree\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { rounds: 1 }))

            expect(turns[0]?.prompt).toContain('"confidence"')
            expect(outcome).toMatchObject({ outOfScope: 2, unanchored: 0 })
            expect(outcome.groups[0]?.rounds[0]?.outOfScope).toBe(2)
            expect(
                outcome.findings.map(({ code, category, confidence, rule }) => ({ code, category, confidence, rule })),
            ).toEqual([
                {
                    code: 'one',
                    category: 'style',
                    confidence: 'medium',
                    rule: { id: 'errors', quote: '  Errors carry context.  ' },
                },
                { code: 'two', category: 'bug', confidence: 'high', rule: undefined },
                { code: 'three', category: 'bug', confidence: 'high', rule: undefined },
            ])
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('omits the rule field from the prompt when the group has no rules', (context) => {
        const { commit, reviewInput, sandbox, turns } = stationFixture(context, { reply: () => report() })
        const head = commit({ 'src/app.ts': 'one\n' })

        return Effect.gen(function* () {
            yield* runReview(reviewInput(head))

            expect(turns[0]?.prompt).not.toContain('"rule"')
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('moves a finding to the only other file of its group where its quote anchors', (context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, {
            reply: () =>
                report(
                    finding('src/a.ts', 'const b = 2', { message: 'moved' }),
                    finding('lib/y.ts', 'shared()', { message: 'ambiguous' }),
                    finding('lib/z.ts', 'const b = 2', { message: 'outside', category: 'performance' }),
                ),
        })
        const head = commit({ 'src/a.ts': 'const a = 1\nshared()\n', 'src/b.ts': 'const b = 2\nshared()\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { rounds: 1 }))

            expect(outcome.unanchored).toBe(1)
            expect(outcome.findings.map(({ path, message, startLine }) => [path, message, startLine])).toEqual([
                ['src/b.ts', 'moved', 1],
                ['src/b.ts', 'outside', 1],
            ])
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })
})

describe('effort tiers', () => {
    const AUTO = { mode: 'auto', sensitive: [] } as const

    it.effect('reviews a solo change in one round without a filter turn', (context) => {
        const { commit, reviewInput, sandbox, turns, filters } = stationFixture(context, {
            reply: () => report(finding('src/app.ts', 'one')),
        })
        const head = commit({ 'src/app.ts': 'one\ntwo\n', 'src/b.ts': 'b\n', 'src/c.ts': 'c\n', 'src/d.ts': 'd\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { rounds: 3, effort: AUTO }))

            expect(turns.map((turn) => turn.label)).toEqual(['review-g1-r1'])
            expect(filters).toHaveLength(0)
            expect(outcome).toMatchObject({ _tag: 'findings', effort: 'solo', grouping: 'fixed' })
            expect(outcome.groups).toHaveLength(1)
            expect(outcome.groups[0]?.filter?.status).toBe('skipped')
            expect(outcome.findings).toHaveLength(1)
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('reviews a solo+ change in one group with rounds and a filter', (context) => {
        const { commit, reviewInput, sandbox, turns, filters } = stationFixture(context, {
            reply: (_turn, index) => (index === 0 ? report(finding('src/app.ts', 'one')) : report()),
        })
        const head = commit({ 'src/app.ts': 'one\n', 'lib/b.ts': 'b\n', 'docs/c.ts': 'c\n', 'd/d.ts': 'd\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { rounds: 3, effort: AUTO }))

            expect(turns.map((turn) => turn.label)).toEqual(['review-g1-r1', 'review-g1-r2'])
            expect(filters).toHaveLength(1)
            expect(outcome).toMatchObject({ effort: 'solo+', grouping: 'fixed' })
            expect(outcome.groups[0]?.files).toHaveLength(4)
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('starts a new review when the tier changes', (context) => {
        const { commit, reviewInput, sandbox, turns } = stationFixture(context, { reply: () => report() })
        const head = commit({ 'src/app.ts': 'one\n' })

        return Effect.gen(function* () {
            const led = yield* runReview(reviewInput(head, { effort: LED }))
            const again = yield* runReview(reviewInput(head, { effort: LED }))
            const solo = yield* runReview(reviewInput(head, { effort: AUTO }))

            expect([led.effort, again.effort, solo.effort]).toEqual(['led', 'led', 'solo'])
            expect(turns).toHaveLength(2)
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })
})

const TESTED = {
    'src/a.ts': 'const a = 1\n',
    'src/__tests__/a.test.ts': 'expect(a).toBe(1)\n',
}

const big = (name: string) => Array.from({ length: 500 }, (_value, index) => `const ${name}${index} = 0`).join('\n')

const judged = (extra: Record<string, unknown> = {}): Reply => ({
    report: { dropped: [], clusters: [], verdict: 'incorrect', explanation: 'the guard is missing', ...extra },
})

describe('lead turn', () => {
    it.effect('reviews the shards the lead proposes with their briefs, then the contracts lens', (context) => {
        const { commit, reviewInput, sandbox, turns, leads } = stationFixture(context, {
            base: { '.loopfab/review/rules/lib.md': "---\npaths: ['lib/**']\n---\nLib rule.\n" },
            lead: () => sharded(['src/a.ts', 'lib/c.ts'], ['src/b.ts', 'lib/d.ts']),
            reply: (turn) => (turn.label === 'review-g1-r1' ? report(finding('src/a.ts', 'const a = 1')) : report()),
        })
        const head = commit(FOUR_FILES)

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { effort: LED }))

            expect(leads[0]?.prompt).toContain(LEAD_FILE)
            expect(leads[0]?.prompt).toContain('at most 6 shards')
            expect(JSON.parse(leads[0]?.inputs['files.json'] ?? '')).toContainEqual({
                path: 'src/a.ts',
                status: 'added',
                changedLines: 1,
            })
            expect(leads[0]?.inputs['diff.patch']).toContain('+const d = 4')
            expect(outcome.grouping).toBe('lead')
            expect(outcome.groups.map(({ files, rules, brief, lens }) => ({ files, rules, brief, lens }))).toEqual([
                { files: ['src/a.ts', 'lib/c.ts'], rules: ['lib'], brief: 'brief 1', lens: undefined },
                { files: ['src/b.ts', 'lib/d.ts'], rules: ['lib'], brief: 'brief 2', lens: undefined },
                {
                    files: ['lib/c.ts', 'lib/d.ts', 'src/a.ts', 'src/b.ts'],
                    rules: [],
                    brief: undefined,
                    lens: 'contracts',
                },
            ])
            expect(turns.map((turn) => turn.label)).toEqual(['review-g1-r1', 'review-g2-r1', 'review-g3-r1'])
            expect(turns[0]?.inputs['brief.md']).toBe('brief 1')
            expect(turns[0]?.prompt).toContain('brief.md')
            expect(turns[1]?.inputs['confirmed.json']).toBe('[]')
            expect(turns[2]?.prompt).toContain('contracts lens')
            expect(turns[2]?.inputs['brief.md']).toBeUndefined()
            expect(JSON.parse(turns[2]?.inputs['confirmed.json'] ?? '')).toMatchObject([{ path: 'src/a.ts' }])
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect.each([
        { $name: 'no lead report', reply: 'none' as const },
        { $name: 'a malformed report', reply: { raw: 'not json' } },
        { $name: 'a missing file', reply: sharded(['src/a.ts', 'src/b.ts', 'lib/c.ts']) },
        { $name: 'a repeated file', reply: sharded(['src/a.ts', 'src/b.ts'], ['lib/c.ts', 'lib/d.ts', 'src/a.ts']) },
        { $name: 'an unknown file', reply: sharded(Object.keys(FOUR_FILES), ['x.ts']) },
        { $name: 'an empty shard', reply: sharded(Object.keys(FOUR_FILES), []) },
        { $name: 'an empty brief', reply: { report: { shards: [{ files: Object.keys(FOUR_FILES), brief: ' ' }] } } },
        {
            $name: 'seven shards',
            reply: sharded(['src/a.ts'], ['src/b.ts'], ['lib/c.ts'], ['lib/d.ts'], [], [], []),
        },
        { $name: 'a failed turn', reply: 'agent-error' as const },
    ])('falls back to directory groups after $$name', ({ reply }, context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, { lead: () => reply, reply: () => report() })
        const head = commit(FOUR_FILES)

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { effort: LED }))

            expect(outcome.grouping).toBe('fallback')
            expect(outcome.groups.map(({ files, brief, lens }) => [files, brief, lens])).toEqual([
                [['lib/c.ts', 'lib/d.ts'], undefined, undefined],
                [['src/a.ts', 'src/b.ts'], undefined, undefined],
                [['lib/c.ts', 'lib/d.ts', 'src/a.ts', 'src/b.ts'], undefined, 'contracts'],
            ])
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('falls back when a shard of several files has more lines than the limit', (context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, {
            lead: () => sharded(['src/a.ts', 'src/b.ts']),
            reply: () => report(),
        })
        const head = commit({ 'src/a.ts': big('a') + '\n', 'src/b.ts': big('b') + '\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { effort: LED }))

            expect(outcome.grouping).toBe('fallback')
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('accepts one large file alone in a shard', (context) => {
        const big = Array.from({ length: 900 }, (_value, index) => `const a${index} = 0`).join('\n')
        const { commit, reviewInput, sandbox } = stationFixture(context, {
            lead: () => sharded(['src/a.ts'], ['src/b.ts']),
            reply: () => report(),
        })
        const head = commit({ 'src/a.ts': big + '\n', 'src/b.ts': 'const b = 2\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { effort: LED }))

            expect(outcome.grouping).toBe('lead')
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('gives the lead the matching rules and routes tagged and attached rules', (context) => {
        const { commit, reviewInput, sandbox, turns, leads } = stationFixture(context, {
            base: {
                '.loopfab/review/rules/secrets.md':
                    "---\npaths: ['src/**']\ntags: [security]\ndescription: No secrets.\n---\nSecrets rule.\n",
                '.loopfab/review/rules/loops.md': "---\npaths: ['lib/**']\ntags: [performance]\n---\nLoops rule.\n",
                '.loopfab/review/rules/naming.md': "---\npaths: ['lib/**']\n---\nNaming rule.\n",
                '.loopfab/review/rules/unused.md': "---\npaths: ['docs/**']\ntags: [contracts]\n---\nUnused rule.\n",
            },
            lead: () => ({
                report: {
                    shards: [
                        { files: ['src/a.ts', 'src/b.ts'], brief: 'brief 1', rules: ['naming', 'unused', 'nope'] },
                        { files: ['lib/c.ts', 'lib/d.ts'], brief: 'brief 2' },
                    ],
                    lenses: [
                        { lens: 'security', rules: ['naming'] },
                        { lens: 'tests', rules: ['naming'] },
                    ],
                },
            }),
            reply: () => report(),
        })
        const head = commit(FOUR_FILES)

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { effort: LED }))

            expect(leads[0]?.prompt).toContain('rules.json')
            expect(JSON.parse(leads[0]?.inputs['rules.json'] ?? '')).toEqual([
                { id: 'loops', tags: ['performance'], paths: ['lib/**'], exclude: [] },
                { id: 'naming', tags: [], paths: ['lib/**'], exclude: [] },
                { id: 'secrets', tags: ['security'], description: 'No secrets.', paths: ['src/**'], exclude: [] },
            ])
            expect(outcome.groups.map(({ rules, lens }) => [lens ?? 'shard', rules])).toEqual([
                ['shard', ['naming', 'secrets']],
                ['shard', ['loops', 'naming']],
                ['contracts', []],
                ['security', ['naming', 'secrets']],
                ['performance', ['loops']],
            ])

            const security = turns.find((turn) => turn.prompt.includes('security lens'))

            expect(Object.keys(security?.inputs ?? {}).filter((name) => name.startsWith('rules/'))).toEqual([
                'rules/naming.md',
                'rules/secrets.md',
            ])
            expect(turns.find((turn) => turn.prompt.includes('performance lens'))?.inputs['rules/loops.md']).toBe(
                'Loops rule.',
            )
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('runs the security lens on sensitive files and keeps tagged rules in the fallback', (context) => {
        const { commit, reviewInput, sandbox, leads } = stationFixture(context, {
            base: { '.loopfab/review/rules/secrets.md': "---\npaths: ['src/**']\ntags: [security]\n---\nSecrets.\n" },
            lead: () => 'none',
            reply: () => report(),
        })
        const head = commit(FOUR_FILES)

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { effort: { mode: 'led', sensitive: ['lib/**'] } }))

            expect(leads[0]?.prompt).toContain('rules.json')
            expect(outcome.grouping).toBe('fallback')
            expect(outcome.groups.map(({ rules, lens }) => [lens ?? 'shard', rules])).toEqual([
                ['shard', []],
                ['shard', ['secrets']],
                ['contracts', []],
                ['security', ['secrets']],
            ])
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('runs the tests lens for changed tests and no lens for one shard', (context) => {
        const { commit, reviewInput, sandbox, turns } = stationFixture(context, {
            base: { 'src/__tests__/a.test.ts': 'expect(a).toBe(0)\n' },
            lead: () => sharded(Object.keys(TESTED)),
            reply: () => report(),
        })
        const head = commit(TESTED)

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { effort: LED }))

            expect(outcome.groups.map((group) => group.lens)).toEqual([undefined, 'tests'])
            expect(turns[1]?.prompt).toContain('tests lens')
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('runs no lens for one shard without changed tests', (context) => {
        const { commit, reviewInput, sandbox, turns } = stationFixture(context, {
            lead: () => sharded(['src/a.ts', 'src/b.ts']),
            reply: () => report(),
        })
        const head = commit({ 'src/a.ts': 'const a = 1\n', 'src/b.ts': 'const b = 2\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { effort: LED }))

            expect(outcome.groups).toHaveLength(1)
            expect(turns).toHaveLength(1)
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('drops a lens finding that repeats a shard finding and keeps one in another shard file', (context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, {
            lead: () => sharded(['src/a.ts', 'src/b.ts'], ['lib/c.ts', 'lib/d.ts']),
            reply: (turn) =>
                ({
                    'review-g1-r1': report(finding('src/a.ts', 'const a = 1', { message: 'shard' })),
                    'review-g3-r1': report(
                        finding('src/a.ts', 'const a = 1', { message: 'repeat' }),
                        finding('lib/d.ts', 'const d = 4', { message: 'contract' }),
                    ),
                })[turn.label] ?? report(),
        })
        const head = commit(FOUR_FILES)

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { effort: LED }))

            expect(outcome.findings.map((item) => [item.path, item.message])).toEqual([
                ['lib/d.ts', 'contract'],
                ['src/a.ts', 'shard'],
            ])
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })
})

describe('review record', () => {
    it.effect('pauses on quota and reviews only the missing groups on resume', (context) => {
        let isQuota = true
        const { commit, reviewInput, sandbox, turns, leads } = stationFixture(context, {
            lead: () => sharded(['src/a.ts', 'src/b.ts'], ['lib/c.ts', 'lib/d.ts']),
            reply: (turn) => (isQuota && turn.label === 'review-g2-r1' ? 'quota' : report()),
        })
        const head = commit(FOUR_FILES)

        return Effect.gen(function* () {
            const paused = yield* runReview(reviewInput(head, { effort: LED }))

            expect(paused._tag).toBe('quota')
            expect(paused.groups.map((group) => group.done)).toEqual([true, false, false])
            expect(Option.map(yield* loadReviewRun('fix-widget'), statusOf)).toEqual(Option.some(['paused', 'quota']))

            isQuota = false
            turns.length = 0
            const resumed = yield* runReview(reviewInput(head, { effort: LED }))

            expect(resumed._tag).toBe('clean')
            expect(leads).toHaveLength(1)
            expect(turns.map((turn) => turn.label)).toEqual(['review-g2-r1', 'review-g3-r1'])
            expect(Option.map(yield* loadReviewRun('fix-widget'), statusOf)).toEqual(Option.some(['finished', 'clean']))
            expect(yield* loadReviewRun('other')).toEqual(Option.none())
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('pauses on quota in the lead turn', (context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, { lead: () => 'quota', reply: () => report() })
        const head = commit(FOUR_FILES)

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { effort: LED }))

            expect(outcome).toMatchObject({ _tag: 'quota', grouping: 'none', groups: [] })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('returns a finished review without a VM and starts over on a new head', (context) => {
        const { commit, reviewInput, sandbox, turns } = stationFixture(context, {
            reply: () => report(finding('src/app.ts', 'one')),
        })
        const first = commit({ 'src/app.ts': 'one\n' })

        return Effect.gen(function* () {
            const reviewed = yield* runReview(reviewInput(first))
            const again = yield* runReview(reviewInput(first))

            expect(turns).toHaveLength(1)
            expect(again).toEqual(reviewed)

            const second = commit({ 'src/app.ts': 'one\nlines\n', 'src/more.ts': lines(2) })
            const fresh = yield* runReview(reviewInput(second))

            expect(turns).toHaveLength(2)
            expect(fresh.head).toBe(second)
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })
})

const APP = 'const user = load()\nif (user === null) return\nshow(user.name)\n'

const dropReply = (...dropped: unknown[]): Reply => ({ report: { dropped } })

const DISPROOF = {
    index: 0,
    path: 'src/app.ts',
    code: 'if (user === null) return',
    reason: 'the null case returns early',
}

describe('review filter', () => {
    it.effect('drops findings the filter disproves with code and reports them apart', (context) => {
        const { commit, reviewInput, sandbox, filters } = stationFixture(context, {
            reply: () =>
                report(
                    finding('src/app.ts', 'show(user.name)', { message: 'user may be null' }),
                    finding('src/app.ts', 'const user = load()', { message: 'load may throw' }),
                ),
            filter: () => dropReply(DISPROOF),
        })
        const head = commit({ 'src/app.ts': APP })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { rounds: 1 }))

            expect(filters.map((turn) => turn.label)).toEqual(['review-g1-filter'])
            expect(JSON.parse(filters[0]?.inputs['findings.json'] ?? '')).toMatchObject([
                { index: 0, message: 'user may be null' },
                { index: 1, message: 'load may throw' },
            ])
            expect(filters[0]?.prompt).toContain('loopfab-filter.json')
            expect(filters[0]?.prompt).toContain('must show this directly')
            expect(filters[0]?.prompt).toContain('Never drop a finding about concurrency')
            expect(outcome).toMatchObject({
                _tag: 'findings',
                findings: [{ message: 'load may throw' }],
                dropped: [
                    {
                        message: 'user may be null',
                        reason: 'the null case returns early',
                        evidence: { path: 'src/app.ts', startLine: 2, endLine: 2 },
                    },
                ],
                rejectedDrops: 0,
            })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('ends clean when every finding is dropped and counts rejected drops', (context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, {
            reply: () => report(finding('src/app.ts', 'show(user.name)')),
            filter: () => dropReply(DISPROOF, { ...DISPROOF, code: 'if (user) return' }),
        })
        const head = commit({ 'src/app.ts': APP })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { rounds: 1 }))

            expect(outcome).toMatchObject({ _tag: 'clean', findings: [], rejectedDrops: 1 })
            expect(outcome.dropped).toHaveLength(1)
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('keeps a critical finding the filter tries to drop', (context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, {
            reply: () => report(finding('src/app.ts', 'show(user.name)', { severity: 'critical' })),
            filter: () => dropReply(DISPROOF),
        })
        const head = commit({ 'src/app.ts': APP })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { rounds: 1 }))

            expect(outcome).toMatchObject({ _tag: 'findings', dropped: [], rejectedDrops: 1 })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect.each([
        { $name: 'a missing report', reply: 'none' as const },
        { $name: 'a malformed report', reply: { raw: '{"dropped": [{"index": 0}]}' } },
        { $name: 'a failed turn', reply: 'agent-error' as const },
    ])('keeps every finding after $name from the filter', ({ reply }, context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, {
            reply: () => report(finding('src/app.ts', 'show(user.name)')),
            filter: () => reply,
        })
        const head = commit({ 'src/app.ts': APP })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { rounds: 1 }))

            expect(outcome).toMatchObject({ _tag: 'findings', findings: [{ path: 'src/app.ts' }], dropped: [] })
            expect(outcome.groups[0]?.filter).toMatchObject({ status: 'skipped' })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('runs no filter for a group without findings', (context) => {
        const { commit, reviewInput, sandbox, filters } = stationFixture(context, { reply: () => report() })
        const head = commit({ 'src/app.ts': APP })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head))

            expect(filters).toEqual([])
            expect(outcome._tag).toBe('clean')
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('pauses on quota in the filter and runs only the filter on resume', (context) => {
        let isOut = true
        const { commit, reviewInput, sandbox, turns, filters } = stationFixture(context, {
            reply: () => report(finding('src/app.ts', 'show(user.name)')),
            filter: () => (isOut ? 'quota' : dropReply(DISPROOF)),
        })
        const head = commit({ 'src/app.ts': APP })

        return Effect.gen(function* () {
            const paused = yield* runReview(reviewInput(head, { rounds: 1 }))

            expect(paused._tag).toBe('quota')
            isOut = false

            const resumed = yield* runReview(reviewInput(head, { rounds: 1 }))

            expect(turns).toHaveLength(1)
            expect(filters).toHaveLength(2)
            expect(resumed).toMatchObject({ _tag: 'clean', dropped: [{ path: 'src/app.ts' }] })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })
})

const CHANGE = { 'specs/fix-widget/spec.md': '# Widget\n\nThe widget SHALL show the name.\n' }

const SPEC = Option.some({ directory: 'specs/fix-widget', prompt: 'Compare the code with specs/fix-widget' })

const conformanceFinding = (extra: Record<string, unknown> = {}) => ({
    dimension: 'completeness',
    severity: 'high',
    requirement: 'Show the name',
    message: 'the name is never shown',
    ...extra,
})

describe('spec conformance', () => {
    it.effect('checks the build against its spec change next to the groups', (context) => {
        const { commit, reviewInput, sandbox, turns, conformances } = stationFixture(context, {
            base: CHANGE,
            reply: () => report(),
            conformance: () =>
                report(
                    conformanceFinding(),
                    conformanceFinding({ dimension: 'correctness', path: 'src/app.ts', code: 'show(user.id)' }),
                ),
        })
        const head = commit({ 'src/app.ts': 'const user = load()\nshow(user.id)\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { conformance: SPEC }))

            expect(turns.map((turn) => turn.label)).toEqual(['review-g1-r1'])
            expect(conformances.map((turn) => turn.label)).toEqual(['review-conformance'])
            expect(conformances[0]?.prompt).toContain('Compare the code with specs/fix-widget')
            expect(conformances[0]?.prompt).toContain('loopfab-conformance.json')
            expect(conformances[0]?.inputs['diff.patch']).toContain('+show(user.id)')
            expect(JSON.parse(conformances[0]?.inputs['files.json'] ?? '')).toEqual([
                { path: 'src/app.ts', status: 'added' },
            ])
            expect(outcome).toMatchObject({
                _tag: 'findings',
                findings: [],
                conformance: {
                    status: 'complete',
                    unanchored: 0,
                    findings: [
                        { dimension: 'completeness', requirement: 'Show the name' },
                        { dimension: 'correctness', path: 'src/app.ts', startLine: 2, endLine: 2 },
                    ],
                },
            })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('drops conformance findings whose quote is not in the code', (context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, {
            base: CHANGE,
            reply: () => report(),
            conformance: () =>
                report(
                    conformanceFinding({ path: 'src/app.ts', code: 'not in the file' }),
                    conformanceFinding({ code: 'show(user.id)' }),
                ),
        })
        const head = commit({ 'src/app.ts': 'show(user.id)\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { conformance: SPEC }))

            expect(outcome).toMatchObject({ _tag: 'clean', conformance: { findings: [], unanchored: 2 } })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('skips the check when the head has no spec change', (context) => {
        const { commit, reviewInput, sandbox, conformances } = stationFixture(context, { reply: () => report() })
        const head = commit({ 'src/app.ts': 'show(user.id)\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { conformance: SPEC }))

            expect(conformances).toEqual([])
            expect(outcome._tag).toBe('clean')
            expect(outcome).not.toHaveProperty('conformance')
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('checks conformance when no file was selected for review', (context) => {
        const { commit, reviewInput, sandbox, turns, conformances } = stationFixture(context, {
            base: CHANGE,
            reply: () => report(),
            conformance: () => report(conformanceFinding()),
        })
        const head = commit({ 'package-lock.json': '{}\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { conformance: SPEC }))

            expect(turns).toEqual([])
            expect(conformances).toHaveLength(1)
            expect(outcome).toMatchObject({ _tag: 'findings', grouping: 'none', groups: [] })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect.each([
        { $name: 'no report', reply: 'none' as const, reason: 'report' },
        { $name: 'a malformed report', reply: { raw: '{"findings":[{}]}' }, reason: 'report' },
        { $name: 'a failed turn', reply: 'agent-error' as const, reason: 'agent' },
    ])('marks the review incomplete after $$name', ({ reply, reason }, context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, {
            base: CHANGE,
            reply: () => report(),
            conformance: () => reply,
        })
        const head = commit({ 'src/app.ts': 'show(user.id)\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { conformance: SPEC }))

            expect(outcome).toMatchObject({ _tag: 'incomplete', conformance: { status: 'incomplete', reason } })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('pauses on quota and runs only the missing check on resume', (context) => {
        const { commit, reviewInput, sandbox, turns, conformances } = stationFixture(context, {
            base: CHANGE,
            reply: () => report(),
            conformance: (_turn, index) => (index === 0 ? 'quota' : report()),
        })
        const head = commit({ 'src/app.ts': 'show(user.id)\n' })

        return Effect.gen(function* () {
            const paused = yield* runReview(reviewInput(head, { conformance: SPEC }))
            const resumed = yield* runReview(reviewInput(head, { conformance: SPEC }))

            expect(paused._tag).toBe('quota')
            expect(turns).toHaveLength(1)
            expect(conformances).toHaveLength(2)
            expect(resumed).toMatchObject({ _tag: 'clean', conformance: { status: 'complete' } })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })
})

it.effect('correlates fake transcripts with two distinct group turns and journal saves', (context) => {
    const { commit, reviewInput, sandbox } = stationFixture(context, {
        transcript: true,
        reply: () => report(),
    })
    const head = commit(FOUR_FILES)
    const events: { event: RunEvent; source: EventSource }[] = []

    return Effect.gen(function* () {
        expect((yield* runReview(reviewInput(head, { effort: LED })))._tag).toBe('clean')
        const starts = events.filter(({ event, source }) => event.type === 'turn.started' && source.group !== undefined)
        const labels: Record<string, string> = {
            'group-1': 'review-g1-r1',
            'group-2': 'review-g2-r1',
            'lens-contracts': 'review-g3-r1',
        }
        expect(starts.map(({ source }) => source.group!).toSorted((left, right) => left.localeCompare(right))).toEqual(
            Object.keys(labels),
        )
        expect(new Set(starts.map(({ source }) => source.vm)).size).toBe(3)
        expect(new Set(starts.map(({ source }) => source.turn)).size).toBe(3)

        for (const start of starts) {
            const { source } = start
            expect(source.turnLabel).toBe(labels[source.group!])
            const message = events.findIndex(
                ({ event, source: from }) => event.type === 'agent.message' && from.turn === source.turn,
            )
            const end = events.findIndex(
                ({ event, source: from }) => event.type === 'turn.ended' && from.turn === source.turn,
            )
            expect(message).toBeGreaterThan(events.indexOf(start))
            expect(end).toBeGreaterThan(message)
            expect(events[message]).toEqual({
                source,
                event: { type: 'agent.message', data: { itemId: 'reviewing', text: source.turnLabel } },
            })
            expect(events[end]).toEqual({ source, event: { type: 'turn.ended', data: { outcome: 'succeeded' } } })
        }

        const saves = events.filter(({ event }) => event.type === 'run.state.saved').map(({ event }) => event.data)
        expect(saves[0]).toMatchObject({ status: 'running' })
        expect(saves.at(-1)).toMatchObject({ status: 'finished' })
    }).pipe(
        Effect.provide(Layer.merge(sandbox, makeRunStateFake())),
        Effect.provideService(EventReporter, (source, event) => Effect.sync(() => void events.push({ source, event }))),
    )
})

it.effect('ends the review turn and its group when interrupted', (context) => {
    const { commit, reviewInput, sandbox } = stationFixture(context, { reply: () => report() })
    const head = commit({ 'src/widget.ts': 'export const widget = 1\n' })
    const events: { event: RunEvent; source: EventSource }[] = []

    return Effect.gen(function* () {
        const running = yield* Deferred.make<void>()
        const review = yield* runReview({
            ...reviewInput(head),
            bindAgent: () => makeAgentFake(() => Deferred.succeed(running, void 0).pipe(Effect.andThen(Effect.never))),
        }).pipe(Effect.forkChild)
        yield* Deferred.await(running)
        yield* Fiber.interrupt(review)
        expect(events.filter(({ event }) => event.type !== 'run.state.saved')).toMatchObject([
            { source: { group: 'group-1' }, event: { type: 'review.group.started' } },
            { source: { group: 'group-1', turn: expect.any(String) }, event: { type: 'turn.started' } },
            {
                source: { group: 'group-1', turn: expect.any(String) },
                event: { type: 'turn.ended', data: { outcome: 'interrupted' } },
            },
            { source: { group: 'group-1' }, event: { type: 'review.group.ended', data: { outcome: 'interrupted' } } },
        ])
    }).pipe(
        Effect.provide(Layer.merge(sandbox, makeRunStateFake())),
        Effect.provideService(EventReporter, (source, event) => Effect.sync(() => void events.push({ source, event }))),
    )
})

const MANY = Array.from({ length: 12 }, (_value, index) => `const v${index} = ${index}`)

const manyFindings = () =>
    report(
        ...MANY.map((line, index) =>
            finding('src/many.ts', line, { severity: index === 5 ? 'critical' : 'low', message: `problem ${index}` }),
        ),
    )

const allIds = MANY.map((_line, index) => `c${index + 1}`)

const clustered = (): Reply => ({
    report: {
        clusters: [
            { title: 'Shared cause', cause: 'one helper', fix: 'fix the helper', findings: allIds.slice(0, 8) },
            { title: 'Rest', cause: 'other', fix: 'other fix', specConflict: true, findings: allIds.slice(8) },
        ],
    },
})

describe('review aggregation', () => {
    it.effect('clusters many findings and keeps every finding', (context) => {
        const { commit, reviewInput, sandbox, aggregates } = stationFixture(context, {
            reply: manyFindings,
            aggregate: clustered,
        })
        const head = commit({ 'src/many.ts': MANY.join('\n') + '\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head))

            expect(aggregates.map((turn) => turn.label)).toEqual(['review-aggregate'])
            expect(aggregates[0]?.mounts.map((mount) => mount.guest)).toEqual(['/work', '/tmp/loopfab-review-input'])
            expect(aggregates[0]?.prompt).toContain('loopfab-aggregate.json')
            expect(JSON.parse(aggregates[0]?.inputs['findings.json'] ?? '[]')).toHaveLength(12)
            expect(outcome._tag).toBe('findings')
            expect(outcome.findings).toHaveLength(12)
            expect(outcome.aggregation?.status).toBe('complete')
            expect(
                outcome.clusters?.map((cluster) => [cluster.title, cluster.severity, cluster.findings.length]),
            ).toEqual([
                ['Shared cause', 'critical', 8],
                ['Rest', 'low', 4],
            ])
            expect(outcome.clusters?.[1]?.specConflict).toBe(true)
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('runs no aggregation for ten findings or fewer', (context) => {
        const { commit, reviewInput, sandbox, aggregates } = stationFixture(context, {
            reply: () => report(...MANY.slice(0, 10).map((line) => finding('src/many.ts', line))),
            aggregate: clustered,
        })
        const head = commit({ 'src/many.ts': MANY.join('\n') + '\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head))

            expect(aggregates).toHaveLength(0)
            expect(outcome.aggregation).toBeUndefined()
            expect(outcome.findings).toHaveLength(10)
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect.each([
        {
            $name: 'a report that loses a finding',
            reply: { report: { clusters: [{ title: 't', cause: 'c', fix: 'f', findings: ['c1'] }] } },
            reason: 'invalid',
        },
        { $name: 'a malformed report', reply: { raw: '{"clusters":"no"}' }, reason: 'report' },
        { $name: 'no report', reply: 'none', reason: 'report' },
        { $name: 'a failed turn', reply: 'agent-error', reason: 'agent' },
    ] as const)('keeps the plain findings after $$name', ({ reply, reason }, context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, {
            reply: manyFindings,
            aggregate: () => reply,
        })
        const head = commit({ 'src/many.ts': MANY.join('\n') + '\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head))

            expect(outcome._tag).toBe('findings')
            expect(outcome.findings).toHaveLength(12)
            expect(outcome.aggregation).toEqual({ status: 'skipped', reason, clusters: [] })
            expect(outcome.clusters).toEqual([])
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('pauses on quota and runs only the aggregation on resume, then reuses it', (context) => {
        let isOut = true
        const { commit, reviewInput, sandbox, turns, filters, aggregates } = stationFixture(context, {
            reply: manyFindings,
            aggregate: () => (isOut ? 'quota' : clustered()),
        })
        const head = commit({ 'src/many.ts': MANY.join('\n') + '\n' })

        return Effect.gen(function* () {
            const paused = yield* runReview(reviewInput(head))

            expect(paused._tag).toBe('quota')
            isOut = false

            const resumed = yield* runReview(reviewInput(head))

            expect(turns).toHaveLength(1)
            expect(filters).toHaveLength(1)
            expect(aggregates).toHaveLength(2)
            expect(resumed.clusters).toHaveLength(2)

            const finished = yield* runReview(reviewInput(head))

            expect(aggregates).toHaveLength(2)
            expect(finished.clusters).toHaveLength(2)
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })
})

describe('review judge', () => {
    const TWO = { 'src/a.ts': 'const a = 1\nguard(a)\n', 'lib/c.ts': 'const c = 3\n' }

    it.effect('drops findings with evidence, keeps protected ones and records the verdict', (context) => {
        const { commit, reviewInput, sandbox, filters, aggregates, judges } = stationFixture(context, {
            base: CHANGE,
            reply: (turn) =>
                turn.label === 'review-g1-r1'
                    ? report(
                          finding('src/a.ts', 'const a = 1', { message: 'disproved' }),
                          finding('src/a.ts', 'guard(a)', { category: 'security', message: 'protected' }),
                      )
                    : report(),
            conformance: () => report(conformanceFinding()),
            judge: () =>
                judged({
                    dropped: [
                        { id: 'c1', path: 'src/a.ts', code: 'guard(a)', reason: 'guarded' },
                        { id: 'c2', path: 'src/a.ts', code: 'guard(a)', reason: 'also guarded' },
                        { id: 's1', path: 'src/a.ts', code: 'guard(a)', reason: 'not a spec gap' },
                        { id: 'c9', path: 'src/a.ts', code: 'guard(a)', reason: 'unknown' },
                    ],
                }),
        })
        const head = commit(TWO)

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { effort: LED, conformance: SPEC }))

            expect(filters).toHaveLength(0)
            expect(aggregates).toHaveLength(0)
            expect(judges.map((turn) => turn.label)).toEqual(['review-judge'])
            expect(judges[0]?.prompt).toContain(JUDGE_FILE)
            expect(judges[0]?.prompt).toContain('specs/fix-widget')
            expect(JSON.parse(judges[0]?.inputs['findings.json'] ?? '').map((item: { id: string }) => item.id)).toEqual(
                ['c1', 'c2', 's1'],
            )
            expect(JSON.parse(judges[0]?.inputs['plan.json'] ?? '')).toEqual([{ files: ['lib/c.ts', 'src/a.ts'] }])
            expect(judges[0]?.inputs['diff.patch']).toContain('+guard(a)')
            expect(outcome).toMatchObject({
                _tag: 'findings',
                rejectedDrops: 3,
                judge: { status: 'complete', verdict: 'incorrect', explanation: 'the guard is missing' },
            })
            expect(outcome.findings.map((item) => item.message)).toEqual(['protected'])
            expect(outcome.dropped).toMatchObject([
                { message: 'disproved', reason: 'guarded', evidence: { path: 'src/a.ts', startLine: 2, endLine: 2 } },
            ])
            expect(outcome.conformance?.findings).toHaveLength(1)
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('runs no judge when no finding is kept', (context) => {
        const { commit, reviewInput, sandbox, judges } = stationFixture(context, {
            reply: () => report(),
            judge: () => judged(),
        })
        const head = commit(TWO)

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { effort: LED }))

            expect(judges).toHaveLength(0)
            expect(outcome).toMatchObject({ _tag: 'clean' })
            expect(outcome.judge).toBeUndefined()
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('clusters the findings left after drops', (context) => {
        const MORE = [...MANY, 'const v12 = 12']
        const { commit, reviewInput, sandbox } = stationFixture(context, {
            reply: (turn) =>
                turn.label === 'review-g1-r1'
                    ? report(
                          ...MORE.map((line, index) => finding('src/many.ts', line, { message: `problem ${index}` })),
                      )
                    : report(),
            judge: () =>
                judged({
                    dropped: [{ id: 'c2', path: 'src/many.ts', code: 'const v0 = 0', reason: 'not real' }],
                    clusters: [
                        { title: 'First', cause: 'a', fix: 'f', findings: ['c1', 'c2', 'c3'] },
                        { title: 'Dropped only', cause: 'b', fix: 'f', findings: [] },
                        {
                            title: 'Rest',
                            cause: 'c',
                            fix: 'f',
                            findings: MORE.slice(3).map((_line, index) => `c${index + 4}`),
                        },
                    ],
                }),
        })
        const head = commit({ 'src/many.ts': MORE.join('\n') + '\n', 'lib/c.ts': 'const c = 3\n' })

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { effort: LED }))

            expect(outcome.findings).toHaveLength(12)
            expect(outcome.aggregation?.status).toBe('complete')
            expect(outcome.clusters?.map((cluster) => [cluster.title, cluster.findings.length])).toEqual([
                ['Rest', 10],
                ['First', 2],
            ])
            expect(outcome.clusters?.flatMap((cluster) => cluster.findings.map((item) => item.message))).not.toContain(
                'problem 1',
            )
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect.each([
        { $name: 'no report', reply: 'none' as const, reason: 'report' },
        { $name: 'a malformed report', reply: { raw: '{"verdict":"maybe"}' }, reason: 'report' },
        { $name: 'a failed turn', reply: 'agent-error' as const, reason: 'agent' },
    ])('keeps every finding after $$name', ({ reply, reason }, context) => {
        const { commit, reviewInput, sandbox } = stationFixture(context, {
            reply: (turn) => (turn.label === 'review-g1-r1' ? report(finding('src/a.ts', 'const a = 1')) : report()),
            judge: () => reply,
        })
        const head = commit(TWO)

        return Effect.gen(function* () {
            const outcome = yield* runReview(reviewInput(head, { effort: LED }))

            expect(outcome).toMatchObject({ _tag: 'findings', judge: { status: 'skipped', reason } })
            expect(outcome.judge?.verdict).toBeUndefined()
            expect(outcome.findings).toHaveLength(1)
            expect(outcome.clusters).toBeUndefined()
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })

    it.effect('pauses on quota in the judge and runs only the judge on resume', (context) => {
        let isQuota = true
        const { commit, reviewInput, sandbox, turns, leads, judges } = stationFixture(context, {
            reply: (turn) => (turn.label === 'review-g1-r1' ? report(finding('src/a.ts', 'const a = 1')) : report()),
            judge: () => (isQuota ? 'quota' : judged({ verdict: 'correct' })),
        })
        const head = commit(TWO)

        return Effect.gen(function* () {
            expect((yield* runReview(reviewInput(head, { effort: LED })))._tag).toBe('quota')

            isQuota = false
            const reviewed = turns.length
            const resumed = yield* runReview(reviewInput(head, { effort: LED }))

            expect(turns).toHaveLength(reviewed)
            expect(leads).toHaveLength(1)
            expect(judges).toHaveLength(2)
            expect(resumed).toMatchObject({ _tag: 'findings', judge: { verdict: 'correct' } })
        }).pipe(Effect.provide(Layer.merge(sandbox, makeRunStateFake())))
    })
})
