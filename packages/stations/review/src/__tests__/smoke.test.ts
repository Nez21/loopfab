import { expect, it } from '@effect/vitest'
import { AgentError } from '@loopfab/contracts'
import { makeAgentFake, makeRunStateFake } from '@loopfab/contracts/testing'
import { SandboxLive, WORK } from '@loopfab/sandbox'
import type { Vm } from '@loopfab/sandbox'
import { Effect, Layer, Option } from 'effect'

import { CONFORMANCE_FILE, FILTER_FILE, REPORT_FILE, runReview } from '../index.ts'

import { repositoryFixture } from './fixture.ts'

const isEnabled = process.env['LOOPFAB_REVIEW_SMOKE'] === '1'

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
            message: 'The loop skips the first item and reads past the end.',
        },
        {
            path: 'src/total.mjs',
            code: 'sum += items[index]',
            severity: 'medium',
            category: 'bug',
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
