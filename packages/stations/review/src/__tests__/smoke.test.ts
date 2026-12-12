import { expect, it } from '@effect/vitest'
import { AgentError } from '@loopfab/contracts'
import { makeAgentFake, makeRunStateFake } from '@loopfab/contracts/testing'
import { SandboxLive, WORK } from '@loopfab/sandbox'
import type { Vm } from '@loopfab/sandbox'
import { Effect, Layer, Option } from 'effect'

import {
    AGGREGATE_FILE,
    CONFORMANCE_FILE,
    FILTER_FILE,
    JUDGE_FILE,
    LEAD_FILE,
    REPORT_FILE,
    runReview,
} from '../index.ts'

import { repositoryFixture } from './fixture.ts'

const isEnabled = process.env['LOOPFAB_REVIEW_SMOKE'] === '1'

const SOLO_PLUS = { mode: 'auto', sensitive: ['**'] } as const

const shell = (vm: Vm, script: string) =>
    vm.exec({ cmd: 'sh', args: ['-c', script], cwd: WORK }).pipe(
        Effect.mapError(() => new AgentError({ reason: 'runtime' })),
        Effect.flatMap((exec) =>
            exec.exitCode === 0 ? Effect.void : new AgentError({ reason: 'exit', exitCode: exec.exitCode }),
        ),
    )

const REPORT = JSON.stringify({
    findings: [
        {
            path: 'src/total.mjs',
            code: 'for (let index = 1; index <= items.length; index++) {',
            severity: 'high',
            category: 'bug',
            confidence: 'high',
            message: 'The loop skips the first item and reads past the end.',
        },
        {
            path: 'src/total.mjs',
            code: 'sum += items[index]',
            severity: 'medium',
            category: 'bug',
            confidence: 'low',
            message: 'items may not be an array.',
        },
    ],
})

const FILTER = JSON.stringify({
    dropped: [
        {
            index: 1,
            path: 'src/total.mjs',
            code: 'if (!Array.isArray(items)) return 0',
            reason: 'The function returns early when items is not an array.',
        },
    ],
})

const CONFORMANCE = JSON.stringify({
    findings: [
        {
            dimension: 'correctness',
            severity: 'high',
            requirement: 'Total every item',
            path: 'src/total.mjs',
            code: 'for (let index = 1; index <= items.length; index++) {',
            message: 'The total skips the first item that the spec says is counted.',
        },
    ],
})

const CHECK_CONFORMANCE = [
    'grep -q "^+.*index <= items.length" /tmp/loopfab-review-input/diff.patch',
    'grep -q "src/total.mjs" /tmp/loopfab-review-input/files.json',
    'grep -q "SHALL count every item" /work/specs/total/spec.md',
    `printf '%s' '${CONFORMANCE}' > ${CONFORMANCE_FILE}`,
].join(' && ')

const REVIEW = [
    'grep -q "^+.*index <= items.length" /tmp/loopfab-review-input/diff.patch',
    'grep -q "index <= items.length" /work/src/total.mjs',
    `printf '%s' '${REPORT}' > ${REPORT_FILE}`,
].join(' && ')

const CHECK_FINDINGS = 'grep -q "items may not be an array" /tmp/loopfab-review-input/findings.json'

const TURN = [
    'if touch /work/written 2>/dev/null; then exit 3; fi',
    `if [ -f /tmp/loopfab-review-input/files.json ]; then ${CHECK_CONFORMANCE}; elif [ -f /tmp/loopfab-review-input/findings.json ]; then ${CHECK_FINDINGS} && printf '%s' '${FILTER}' > ${FILTER_FILE}; else ${REVIEW}; fi`,
].join('; ')

it.live.skipIf(!isEnabled)(
    'reviews a seeded bug in real read-only microVMs, anchors it, filters a disproved finding and checks the spec',
    (context) =>
        Effect.gen(function* () {
            const image = process.env['LOOPFAB_REVIEW_SMOKE_IMAGE']

            if (!image) {
                throw new Error('Set LOOPFAB_REVIEW_SMOKE_IMAGE to a cached compatible image digest')
            }

            const fixture = repositoryFixture(context, {
                'specs/total/spec.md': '# Total\n\nThe total SHALL count every item.\n',
            })
            const head = fixture.commit({
                'src/total.mjs': [
                    'export const total = (items) => {',
                    '    if (!Array.isArray(items)) return 0',
                    '    let sum = 0',
                    '    for (let index = 1; index <= items.length; index++) {',
                    '        sum += items[index]',
                    '    }',
                    '    return sum',
                    '}',
                    '',
                ].join('\n'),
            })

            const outcome = yield* runReview({
                ...fixture.input(head),
                id: 'smoke',
                rounds: 1,
                effort: SOLO_PLUS,
                conformance: Option.some({ directory: 'specs/total', prompt: 'Compare the code with specs/total' }),
                agentVm: { label: 'review-agent', image },
                bindAgent: (vm: Vm) => makeAgentFake(() => shell(vm, TURN)),
            })

            expect(outcome).toMatchObject({
                _tag: 'findings',
                grouping: 'fixed',
                unanchored: 0,
                findings: [{ path: 'src/total.mjs', startLine: 4, endLine: 4, severity: 'high', category: 'bug' }],
                dropped: [
                    {
                        path: 'src/total.mjs',
                        startLine: 5,
                        message: 'items may not be an array.',
                        evidence: { path: 'src/total.mjs', startLine: 2, endLine: 2 },
                    },
                ],
                rejectedDrops: 0,
                conformance: {
                    status: 'complete',
                    unanchored: 0,
                    findings: [{ dimension: 'correctness', path: 'src/total.mjs', startLine: 4, endLine: 4 }],
                },
            })
        }).pipe(Effect.provide(Layer.merge(SandboxLive, makeRunStateFake()))),
    180_000,
)

const MANY = Array.from({ length: 12 }, (_value, index) => `export const v${index} = ${index} * unit`)

const MANY_REPORT = JSON.stringify({
    findings: MANY.map((line, index) => ({
        path: 'src/units.mjs',
        code: line,
        severity: index === 0 ? 'critical' : 'low',
        category: 'bug',
        confidence: 'medium',
        message: `v${index} uses the global unit.`,
    })),
})

const MANY_IDS = MANY.map((_line, index) => `c${index + 1}`)

const CLUSTERS = JSON.stringify({
    clusters: [
        {
            title: 'Global unit',
            cause: 'Every value reads the global unit.',
            fix: 'Pass the unit in.',
            findings: MANY_IDS,
        },
    ],
})

const AGGREGATE_TURN = [
    'if touch /work/written 2>/dev/null; then exit 3; fi',
    `if grep -q '"id":"c12"' /tmp/loopfab-review-input/findings.json 2>/dev/null; then printf '%s' '${CLUSTERS}' > ${AGGREGATE_FILE}; elif [ -f /tmp/loopfab-review-input/findings.json ]; then printf '%s' '{"dropped":[]}' > ${FILTER_FILE}; else printf '%s' '${MANY_REPORT}' > ${REPORT_FILE}; fi`,
].join('; ')

it.live.skipIf(!isEnabled)(
    'aggregates many findings into clusters in a real read-only microVM',
    (context) =>
        Effect.gen(function* () {
            const image = process.env['LOOPFAB_REVIEW_SMOKE_IMAGE']

            if (!image) {
                throw new Error('Set LOOPFAB_REVIEW_SMOKE_IMAGE to a cached compatible image digest')
            }

            const fixture = repositoryFixture(context, {})
            const head = fixture.commit({ 'src/units.mjs': MANY.join('\n') + '\n' })

            const outcome = yield* runReview({
                ...fixture.input(head),
                id: 'smoke-many',
                rounds: 1,
                effort: SOLO_PLUS,
                conformance: Option.none(),
                agentVm: { label: 'review-agent', image },
                bindAgent: (vm: Vm) => makeAgentFake(() => shell(vm, AGGREGATE_TURN)),
            })

            expect(outcome._tag).toBe('findings')
            expect(outcome.findings).toHaveLength(12)
            expect(outcome.aggregation?.status).toBe('complete')
            expect(
                outcome.clusters?.map((cluster) => [cluster.title, cluster.severity, cluster.findings.length]),
            ).toEqual([['Global unit', 'critical', 12]])
        }).pipe(Effect.provide(Layer.merge(SandboxLive, makeRunStateFake()))),
    180_000,
)

const TOTAL = [
    'export const total = (items) => {',
    '    if (!Array.isArray(items)) return 0',
    '    let sum = 0',
    '    for (let index = 1; index <= items.length; index++) {',
    '        sum += items[index]',
    '    }',
    '    return sum',
    '}',
    '',
].join('\n')

const SHARDS = JSON.stringify({
    shards: [
        { files: ['src/total.mjs'], brief: 'Sums the items; check the loop bounds.' },
        { files: ['lib/format.mjs'], brief: 'Formats the sum for display.' },
    ],
})

const JUDGEMENT = JSON.stringify({
    dropped: [
        {
            id: 'c2',
            path: 'src/total.mjs',
            code: 'if (!Array.isArray(items)) return 0',
            reason: 'The function returns early when items is not an array.',
        },
    ],
    clusters: [],
    verdict: 'incorrect',
    explanation: 'The loop skips the first item.',
})

const INPUT_DIR = '/tmp/loopfab-review-input'

const LED_TURN = [
    'if touch /work/written 2>/dev/null; then exit 3; fi',
    `if grep -q '"changedLines"' ${INPUT_DIR}/files.json 2>/dev/null; then grep -q "^+.*format" ${INPUT_DIR}/diff.patch && printf '%s' '${SHARDS}' > ${LEAD_FILE}`,
    `elif [ -f ${INPUT_DIR}/plan.json ]; then grep -q "loop bounds" ${INPUT_DIR}/plan.json && grep -q '"id":"c2"' ${INPUT_DIR}/findings.json && printf '%s' '${JUDGEMENT}' > ${JUDGE_FILE}`,
    `elif grep -q "loop bounds" ${INPUT_DIR}/brief.md 2>/dev/null; then printf '%s' '${REPORT}' > ${REPORT_FILE}`,
    `else printf '%s' '{"findings":[]}' > ${REPORT_FILE}; fi`,
].join('; ')

it.live.skipIf(!isEnabled)(
    'leads, shards, runs the contracts lens and judges in real read-only microVMs',
    (context) =>
        Effect.gen(function* () {
            const image = process.env['LOOPFAB_REVIEW_SMOKE_IMAGE']

            if (!image) {
                throw new Error('Set LOOPFAB_REVIEW_SMOKE_IMAGE to a cached compatible image digest')
            }

            const fixture = repositoryFixture(context, {})
            const head = fixture.commit({
                'src/total.mjs': TOTAL,
                'lib/format.mjs': 'export const format = (sum) => `${sum}`\n',
            })

            const outcome = yield* runReview({
                ...fixture.input(head),
                id: 'smoke-led',
                rounds: 1,
                effort: { mode: 'led', sensitive: [] },
                conformance: Option.none(),
                agentVm: { label: 'review-agent', image },
                bindAgent: (vm: Vm) => makeAgentFake(() => shell(vm, LED_TURN)),
            })

            expect(outcome).toMatchObject({
                _tag: 'findings',
                effort: 'led',
                grouping: 'lead',
                findings: [{ path: 'src/total.mjs', startLine: 4, endLine: 4 }],
                dropped: [{ message: 'items may not be an array.', evidence: { startLine: 2, endLine: 2 } }],
                rejectedDrops: 0,
                judge: { status: 'complete', verdict: 'incorrect' },
            })
            expect(outcome.groups.map((group) => [group.files, group.lens, group.done])).toEqual([
                [['src/total.mjs'], undefined, true],
                [['lib/format.mjs'], undefined, true],
                [['lib/format.mjs', 'src/total.mjs'], 'contracts', true],
            ])
        }).pipe(Effect.provide(Layer.merge(SandboxLive, makeRunStateFake()))),
    240_000,
)
