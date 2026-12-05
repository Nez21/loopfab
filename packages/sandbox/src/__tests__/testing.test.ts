import { describe, expect, it } from '@effect/vitest'
import { Effect, Stream } from 'effect'

import { Sandbox } from '../sandbox.ts'
import { makeSandboxFake } from '../testing.ts'

const SPEC = { label: 'fake', image: 'alpine:3', allowUnpinned: true, mounts: [{ host: '/nowhere', guest: '/source' }] }

describe('SandboxFake', () => {
    it.effect('replies by longest argv prefix, records calls and lifecycle', () =>
        Effect.gen(function* () {
            const fake = makeSandboxFake({
                scripts: [
                    { argv: ['git'], reply: { exitCode: 1, stderr: 'generic' } },
                    { argv: ['git', 'rev-parse'], reply: { stdout: 'abc\n' } },
                ],
            })

            const name = yield* Effect.scoped(
                Effect.gen(function* () {
                    const sandbox = yield* Sandbox
                    const vm = yield* sandbox.create(SPEC)

                    expect(vm.mounts).toEqual([{ host: '/nowhere', guest: '/source', writable: false }])
                    expect((yield* vm.exec({ cmd: 'git', args: ['rev-parse', 'HEAD'] })).stdout).toBe('abc\n')
                    expect((yield* vm.exec({ cmd: 'git', args: ['status'] })).exitCode).toBe(1)
                    expect((yield* vm.exec({ cmd: 'make' })).exitCode).toBe(127)

                    return vm.name
                }),
            ).pipe(Effect.provide(fake.layer))

            expect(fake.events.map((event) => event._tag)).toEqual(['Created', 'Exec', 'Exec', 'Exec', 'Released'])
            expect(fake.commands(name).map((command) => command.cmd)).toEqual(['git', 'git', 'make'])
        }),
    )

    it.effect('streams the scripted output and models hangs as timeouts', () =>
        Effect.gen(function* () {
            const fake = makeSandboxFake({
                scripts: [
                    { argv: ['echo'], reply: { stdout: 'hi', exitCode: 0 } },
                    { argv: ['sleep'], reply: { hang: true, stdout: 'zz' } },
                ],
            })
            const vm = yield* fake.service.create(SPEC)
            const events = yield* Stream.runCollect(vm.execStream({ cmd: 'echo' }))
            const timeout = yield* Effect.flip(vm.exec({ cmd: 'sleep', timeoutMs: 5 }))

            expect(events.map((event) => event._tag)).toEqual(['Stdout', 'Exit'])
            expect(timeout).toMatchObject({ _tag: 'CommandTimeout', stdout: 'zz', timeoutMs: 5 })
        }),
    )

    it.effect('validates specs like the real service and can fail creates', () =>
        Effect.gen(function* () {
            const invalid = yield* Effect.flip(makeSandboxFake().service.create({ label: 'x', image: 'alpine:3' }))
            const failing = yield* Effect.flip(makeSandboxFake({ failCreate: 'no kvm' }).service.create(SPEC))
            const reserved = yield* Effect.flip(
                makeSandboxFake().service.create({ ...SPEC, mounts: [{ host: '/', guest: '/tmp' }] }),
            )

            const dnsOffline = yield* Effect.flip(
                makeSandboxFake().service.create({ ...SPEC, dns: { nameservers: ['100.100.100.100'] } }),
            )

            expect(invalid._tag).toBe('InvalidSpec')
            expect(dnsOffline).toMatchObject({ _tag: 'InvalidSpec', message: expect.stringMatching(/allowed host/) })
            expect(failing).toMatchObject({ _tag: 'CreateFailed', message: 'no kvm' })
            expect(reserved).toMatchObject({ _tag: 'InvalidSpec', message: expect.stringMatching(/reserved/) })
        }),
    )
})
