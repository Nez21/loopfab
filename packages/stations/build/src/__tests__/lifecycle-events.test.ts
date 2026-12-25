import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from '@effect/vitest'
import { AgentError, EventReporter } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { CreateFailed, Sandbox } from '@loopfab/sandbox'
import { Cause, Deferred, Effect, Fiber } from 'effect'

import { runBuild } from '../index.ts'

import { fixture, sandboxFixture } from './fixture.ts'

it.effect('reports an interrupted turn and releases its VM', (context) =>
    Effect.gen(function* () {
        const repository = fixture(context)
        const vm = sandboxFixture(repository.base)
        const started = yield* Deferred.make<string>()
        const events: RunEvent[] = []
        const fiber = yield* runBuild({
            ...repository.input,
            bindAgent: (guest) =>
                makeAgentFake(() =>
                    Deferred.succeed(started, guest.mounts[0]?.host ?? '').pipe(Effect.andThen(Effect.never)),
                ),
        }).pipe(
            Effect.provide(vm.layer),
            Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
            Effect.forkChild,
        )
        const source = yield* Deferred.await(started)
        expect(existsSync(source)).toBe(true)
        yield* Fiber.interrupt(fiber)
        const exit = yield* Fiber.await(fiber)

        expect(exit._tag === 'Failure' && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
        expect(events).toContainEqual({ type: 'turn.ended', data: { outcome: 'interrupted', durationMs: 0 } })
        expect(vm.events.at(-1)?._tag).toBe('Released')
        expect(existsSync(source)).toBe(false)
        expect(repository.git('branch', '--list', 'loopfab/build/*')).toBe('')
    }),
)

it.effect('correlates repair turns in the same VM and reports the failed check', (context) =>
    Effect.gen(function* () {
        const repository = fixture(context)
        writeFileSync(join(repository.repository, 'candidate.txt'), 'candidate\n')
        repository.git('add', 'candidate.txt')
        repository.git('commit', '-m', 'candidate')
        let checks = 0
        const candidate = repository.bundle()
        const vm = sandboxFixture(repository.base, candidate, () =>
            Effect.sync(() => ({
                exitCode: checks++ === 0 ? 1 : 0,
                stdout: '',
                stderr: '',
                stdoutTruncated: false,
                stderrTruncated: false,
            })),
        )
        const events: { source: EventSource; event: RunEvent }[] = []
        const outcome = yield* runBuild({ ...repository.input, maxRepairs: 2 }).pipe(
            Effect.provide(vm.layer),
            Effect.provideService(EventReporter, (source, event) =>
                Effect.sync(() => void events.push({ source, event })),
            ),
        )

        const steps = events.filter(({ event }) => event.type !== 'run.state.saved')
        expect(steps.map(({ event }) => event.type)).toEqual([
            'turn.started',
            'turn.ended',
            'check.started',
            'check.ended',
            'turn.started',
            'turn.ended',
            'check.started',
            'check.ended',
            'published',
        ])
        expect(steps[2]?.source.vm).toEqual(expect.any(String))
        expect(steps[6]?.source.vm).toEqual(expect.any(String))
        expect(steps[3]?.source.vm).toBe(steps[2]?.source.vm)
        expect(steps[7]?.source.vm).toBe(steps[6]?.source.vm)
        expect(steps[2]?.source.vm).not.toBe(steps[6]?.source.vm)
        expect(steps[3]?.event.data).toMatchObject({ outcome: 'failed', exitCode: 1 })
        expect(steps[0]?.source.vm).toEqual(expect.any(String))
        expect(steps[4]?.source.vm).toEqual(expect.any(String))
        expect(steps[1]?.source).toEqual(steps[0]?.source)
        expect(steps[5]?.source).toEqual(steps[4]?.source)
        expect(steps[0]?.source.vm).toBe(steps[4]?.source.vm)
        expect(steps[0]?.source.turn).toEqual(expect.any(String))
        expect(steps[4]?.source.turn).toEqual(expect.any(String))
        expect(steps[0]?.source.turn).not.toBe(steps[4]?.source.turn)
        const saves = events.filter(({ event }) => event.type === 'run.state.saved').map(({ event }) => event.data)
        expect(saves).toMatchObject([
            { ref: 'refs/loopfab/runs/build/fixture', status: 'running' },
            {
                ref: 'refs/loopfab/runs/build/fixture',
                status: 'running',
                checkpointRef: 'refs/loopfab/checkpoints/build/fixture',
                checkpointCommit: candidate.commit,
            },
            { ref: 'refs/loopfab/runs/build/fixture', status: 'finished' },
        ])
        expect(outcome._tag).toBe('published')
        expect(outcome.checks.map((check) => check._tag === 'exited' && check.exitCode)).toEqual([1, 0])
    }),
)

it.effect('reports a turn execution deadline as timeout', (context) =>
    Effect.gen(function* () {
        const { base, input } = fixture(context)
        const vm = sandboxFixture(base)
        const events: RunEvent[] = []
        yield* runBuild({
            ...input,
            bindAgent: () => makeAgentFake(() => Effect.fail(new AgentError({ reason: 'timeout', exitCode: 7 }))),
        }).pipe(
            Effect.provide(vm.layer),
            Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
        )
        expect(events).toContainEqual({
            type: 'turn.ended',
            data: { outcome: 'timeout', reason: 'timeout', exitCode: 7, durationMs: 0 },
        })
    }),
)

it.effect('ends the check as failed when check VM setup fails', (context) =>
    Effect.gen(function* () {
        const repository = fixture(context)
        writeFileSync(join(repository.repository, 'candidate.txt'), 'candidate\n')
        repository.git('add', 'candidate.txt')
        repository.git('commit', '-m', 'candidate')
        const vm = sandboxFixture(repository.base, repository.bundle())
        const events: { source: EventSource; event: RunEvent }[] = []
        const failure = yield* runBuild(repository.input).pipe(
            Effect.updateService(Sandbox, (sandbox) => ({
                ...sandbox,
                create: (spec) =>
                    spec.label === 'build-check'
                        ? Effect.fail(new CreateFailed({ vm: spec.label, message: 'unavailable' }))
                        : sandbox.create(spec),
            })),
            Effect.provide(vm.layer),
            Effect.provideService(EventReporter, (source, event) =>
                Effect.sync(() => void events.push({ source, event })),
            ),
            Effect.flip,
        )

        expect(failure).toMatchObject({ phase: 'check', operation: 'create-vm' })
        const checks = events.filter(({ event }) => event.type === 'check.started' || event.type === 'check.ended')
        expect(checks).toEqual([
            { source: { vm: expect.any(String) }, event: { type: 'check.started', data: { name: 'build-check' } } },
            {
                source: checks[0]?.source,
                event: { type: 'check.ended', data: { name: 'build-check', outcome: 'failed', durationMs: 0 } },
            },
        ])
    }),
)
