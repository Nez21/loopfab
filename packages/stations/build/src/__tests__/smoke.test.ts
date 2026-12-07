import { execFileSync } from 'node:child_process'

import { it, expect } from '@effect/vitest'
import { AgentError, Quota } from '@loopfab/contracts'
import { makeAgentFake, makeRunStateFake } from '@loopfab/contracts/testing'
import { Sandbox, SandboxLive, WORK } from '@loopfab/sandbox'
import type { Vm } from '@loopfab/sandbox'
import { Effect } from 'effect'

import { runBuild } from '../index.ts'

import { fixture } from './fixture.ts'

it.live.skipIf(process.env['LOOPFAB_BUILD_SMOKE'] !== '1')(
    'checks and publishes one real candidate, leaves the branch absent on failed check, and resumes from a checkpoint',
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
                    check: { command: 'node --test', timeoutMs: 30_000, resources: {} },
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
                    expect(repository.git('show', 'loopfab/build/pass:answer.txt')).toBe('correct')
                    expect(repository.git('ls-tree', '-r', '--name-only', 'loopfab/build/pass')).not.toContain(
                        'check-only.txt',
                    )
                    expect(repository.git('rev-list', '--count', `${repository.base}..loopfab/build/pass`)).toBe('1')
                } else {
                    expect(result).toMatchObject({ _tag: 'check-failed', check: { _tag: 'exited', exitCode: 1 } })
                    expect(repository.git('branch', '--list', 'loopfab/build/fail')).toBe('')
                }
            }

            let turns = 0
            const resumable = {
                ...repository.input,
                workItem: { id: 'resume', body: repository.input.workItem.body },
                agentVm: { label: 'build-agent', image },
                checkImage: image,
                check: { command: 'node --test', timeoutMs: 30_000, resources: {} },
                maxRepairs: 1,
                bindAgent: (vm: Vm) => {
                    vmNames.push(vm.name)

                    return makeAgentFake(() => {
                        turns++

                        if (turns === 2) {
                            return Effect.fail(new Quota())
                        }

                        return vm
                            .exec({
                                cmd: 'sh',
                                args: [
                                    '-c',
                                    turns === 1
                                        ? 'printf wrong > answer.txt'
                                        : 'test "$(cat answer.txt)" = wrong && test -z "$(git status --porcelain --untracked-files=no)" || exit 9; printf correct > answer.txt',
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
                    })
                },
            }
            const paused = yield* runBuild(resumable)
            expect(paused).toMatchObject({ _tag: 'quota', checks: [{ _tag: 'exited', exitCode: 1 }] })
            const resumed = yield* runBuild(resumable)
            expect(resumed).toMatchObject({ _tag: 'published', checks: [{ exitCode: 1 }, { exitCode: 0 }] })
            expect(repository.git('show', 'loopfab/build/resume:answer.txt')).toBe('correct')

            const remaining = execFileSync(runtime.runtime.msbPath, ['list', '--quiet'], { encoding: 'utf8' })
                .trim()
                .split('\n')
            expect(remaining.filter((name) => !before.includes(name) && name.startsWith('build-check-'))).toEqual([])

            for (const name of vmNames) {
                expect(remaining).not.toContain(name)
            }
        }).pipe(Effect.provide([SandboxLive, makeRunStateFake()])),
    240_000,
)
