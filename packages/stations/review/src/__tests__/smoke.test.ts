import { expect, it } from '@effect/vitest'
import { AgentError } from '@loopfab/contracts'
import { makeAgentFake, makeRunStateFake } from '@loopfab/contracts/testing'
import { SandboxLive, WORK } from '@loopfab/sandbox'
import type { Vm } from '@loopfab/sandbox'
import { Effect, Layer } from 'effect'

import { REPORT_FILE, runReview } from '../index.ts'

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
    ],
})

const REVIEW = [
    'if touch /work/written 2>/dev/null; then exit 3; fi',
    'grep -q "^+.*index <= items.length" /tmp/loopfab-review-input/diff.patch',
    'grep -q "index <= items.length" /work/src/total.mjs',
    `printf '%s' '${REPORT}' > ${REPORT_FILE}`,
].join(' && ')

it.live.skipIf(!isEnabled)(
    'reviews a seeded bug in real read-only microVMs and anchors the finding',
    (context) =>
        Effect.gen(function* () {
            const image = process.env['LOOPFAB_REVIEW_SMOKE_IMAGE']

            if (!image) {
                throw new Error('Set LOOPFAB_REVIEW_SMOKE_IMAGE to a cached compatible image digest')
            }

            const fixture = repositoryFixture(context)
            const head = fixture.commit({
                'src/total.mjs': [
                    'export const total = (items) => {',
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
                agentVm: { label: 'review-agent', image },
                bindAgent: (vm: Vm) => makeAgentFake(() => shell(vm, REVIEW)),
            })

            expect(outcome).toMatchObject({
                _tag: 'findings',
                grouping: 'fixed',
                unanchored: 0,
                findings: [{ path: 'src/total.mjs', startLine: 3, endLine: 3, severity: 'high', category: 'bug' }],
            })
        }).pipe(Effect.provide(Layer.merge(SandboxLive, makeRunStateFake()))),
    180_000,
)
