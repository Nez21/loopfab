import { execFileSync } from 'node:child_process'

import { it, expect } from '@effect/vitest'
import { AgentError } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { Sandbox, SandboxLive, WORK } from '@loopfab/sandbox'
import { Effect } from 'effect'

import { runBuild } from '../index.ts'

import { fixture } from './fixture.ts'

it.live.skipIf(process.env['LOOPFAB_BUILD_SMOKE'] !== '1')(
    'checks and publishes one real candidate, then leaves the branch absent on failed check',
    (context) =>
        Effect.gen(function* () {
            const image = process.env['LOOPFAB_BUILD_SMOKE_IMAGE']

            if (!image) {
                throw new Error('Set LOOPFAB_BUILD_SMOKE_IMAGE to a cached compatible image digest')
            }

            const repository = fixture(context, {
                'fixture.test.mjs': `import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { strictEqual } from 'node:assert'
import { test } from 'node:test'
test('checks the agent candidate in a fresh workspace', () => {
  strictEqual(existsSync('/tmp/agent-only'), false)
  strictEqual(readFileSync('answer.txt', 'utf8'), 'correct')
  writeFileSync('answer.txt', 'changed during check')
  writeFileSync('check-only.txt', 'not published')
})
`,
            })
            const sandbox = yield* Sandbox
            const runtime = yield* sandbox.preflight
            const vmNames: string[] = []
            const before = execFileSync(runtime.runtime.msbPath, ['list', '--quiet'], { encoding: 'utf8' })
                .trim()
                .split('\n')

            for (const correct of [true, false]) {
                const id = correct ? 'pass' : 'fail'
                const result = yield* runBuild({
                    ...repository.input,
                    workItem: { id, body: repository.input.workItem.body },
                    agentVm: { label: 'build-agent', image },
                    checkImage: image,
                    check: { command: 'node --test', timeoutMs: 30_000 },
                    bindAgent: (vm) => {
                        vmNames.push(vm.name)

                        return makeAgentFake(() =>
                            vm
                                .exec({
                                    cmd: 'sh',
                                    args: [
                                        '-c',
                                        correct
                                            ? 'printf correct > answer.txt; touch /tmp/agent-only'
                                            : 'printf wrong > answer.txt',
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
                                ),
                        )
                    },
                })

                if (correct) {
                    expect(result._tag).toBe('published')
                    expect(repository.git('show', 'loopfab/pass:answer.txt')).toBe('correct')
                    expect(repository.git('ls-tree', '-r', '--name-only', 'loopfab/pass')).not.toContain(
                        'check-only.txt',
                    )
                    expect(repository.git('rev-list', '--count', `${repository.base}..loopfab/pass`)).toBe('1')
                } else {
                    expect(result).toMatchObject({ _tag: 'check-failed', check: { _tag: 'exited', exitCode: 1 } })
                    expect(repository.git('branch', '--list', 'loopfab/fail')).toBe('')
                }
            }

            const remaining = execFileSync(runtime.runtime.msbPath, ['list', '--quiet'], { encoding: 'utf8' })
                .trim()
                .split('\n')
            expect(remaining.filter((name) => !before.includes(name) && name.startsWith('build-check-'))).toEqual([])

            for (const name of vmNames) {
                expect(remaining).not.toContain(name)
            }
        }).pipe(Effect.provide(SandboxLive)),
    120_000,
)
