import { it, expect } from '@effect/vitest'
import { AgentError, Spec } from '@loopfab/contracts'
import { makeAgentFake, makeRunStateFake, makeSpecFake } from '@loopfab/contracts/testing'
import { SandboxLive, WORK } from '@loopfab/sandbox'
import { Effect, Layer } from 'effect'

import { runVerify } from '../index.ts'

import { SCENARIOS, TOKEN, repositoryFixture } from './fixture.ts'

const TEST_FILE = `import { strictEqual } from 'node:assert'
import { test } from 'node:test'
import { greet } from '../src/greet.mjs'
test('greets by name [${TOKEN}]', () => {
  strictEqual(greet('Ada'), 'hello Ada')
})
`

const spec = Layer.effect(
    Spec,
    Effect.gen(function* () {
        const fake = yield* Spec

        return { ...fake, scenarios: () => ({ command: 'true', read: () => Effect.succeed(SCENARIOS) }) }
    }),
).pipe(Layer.provide(makeSpecFake()))

it.live.skipIf(process.env['LOOPFAB_VERIFY_SMOKE'] !== '1')(
    'writes acceptance tests that fail on base and pass on head, then reruns them frozen on a new head',
    (context) =>
        Effect.gen(function* () {
            const image = process.env['LOOPFAB_VERIFY_SMOKE_IMAGE']

            if (!image) {
                throw new Error('Set LOOPFAB_VERIFY_SMOKE_IMAGE to a cached image digest with node')
            }

            const fixture = repositoryFixture(context)
            const base = fixture.apply({ 'src/greet.mjs': "export const greet = () => 'hi'\n" })
            const head = fixture.apply({
                'src/greet.mjs': 'export const greet = (name) => `hello ${name}`\n',
                'specs/fixture/proposal.md': 'why\n',
            })
            let turns = 0
            const input = {
                ...fixture.input,
                base,
                head,
                agentVm: { label: 'verify-agent', image },
                checkImage: image,
                acceptance: {
                    command:
                        'node --test --test-reporter=junit --test-reporter-destination="$LOOPFAB_JUNIT" $LOOPFAB_TEST_FILES',
                    paths: ['tests/**'],
                    timeoutMs: 60_000,
                    resources: {},
                },
                bindAgent: (vm: Parameters<typeof fixture.input.bindAgent>[0]) =>
                    makeAgentFake(() => {
                        turns += 1

                        return vm
                            .exec({
                                cmd: 'sh',
                                args: [
                                    '-c',
                                    `mkdir -p tests && printf %s '${Buffer.from(TEST_FILE).toString('base64')}' | base64 -d > tests/greet.test.mjs`,
                                ],
                                cwd: WORK,
                            })
                            .pipe(
                                Effect.mapError(() => new AgentError({ reason: 'runtime' })),
                                Effect.flatMap((exec) =>
                                    exec.exitCode === 0
                                        ? Effect.void
                                        : new AgentError({ reason: 'exit', exitCode: exec.exitCode }),
                                ),
                            )
                    }),
            }

            const first = yield* runVerify(input)

            expect(first).toMatchObject({ _tag: 'passed', items: [{ id: TOKEN, verdict: 'pass' }] })
            expect(fixture.git('show', 'loopfab/verify/fixture:tests/greet.test.mjs')).toContain(TOKEN)

            const broken = fixture.apply({ 'src/greet.mjs': 'export const greet = (name) => `hey ${name}`\n' })
            const second = yield* runVerify({ ...input, head: broken })

            expect(second).toMatchObject({ _tag: 'failed', items: [{ id: TOKEN, verdict: 'fail' }] })
            expect(turns).toBe(1)
        }).pipe(Effect.provide(Layer.mergeAll(SandboxLive, spec, makeRunStateFake()))),
    300_000,
)
