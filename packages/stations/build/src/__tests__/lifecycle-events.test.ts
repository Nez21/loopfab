import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from '@effect/vitest'
import { EventReporter } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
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
        yield* Fiber.interrupt(fiber)
        const exit = yield* Fiber.await(fiber)

        expect(exit._tag === 'Failure' && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
        expect(events).toContainEqual({ type: 'turn.ended', data: { outcome: 'interrupted' } })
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
        const vm = sandboxFixture(repository.base, repository.bundle(), () =>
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
        expect(steps[3]?.event.data).toMatchObject({ outcome: 'failed', exitCode: 1 })
        expect(steps[0]?.source.vm).toBe(steps[4]?.source.vm)
        expect(steps[0]?.source.turn).not.toBe(steps[4]?.source.turn)
        expect(outcome._tag).toBe('published')
        expect(outcome.checks.map((check) => check._tag === 'exited' && check.exitCode)).toEqual([1, 0])
    }),
)
