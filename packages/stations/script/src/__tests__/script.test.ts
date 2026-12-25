import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { EventReporter } from '@loopfab/contracts'
import type { RunEvent } from '@loopfab/contracts'
import { CommandTimeout, CreateFailed, Sandbox } from '@loopfab/sandbox'
import type { Command, ExecResult } from '@loopfab/sandbox'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Effect, Layer, Option } from 'effect'
import type { TestContext } from 'vitest'

import { runScript } from '../index.ts'
import type { ScriptInput } from '../index.ts'

const COMMAND = 'pnpm audit'
const FETCH_COMMAND = 'pnpm fetch --frozen-lockfile'
const REGISTRY = { host: 'registry.npmjs.org', port: 443 }

function scriptFixture(context: TestContext) {
    const temporary = (name: string) => {
        const path = mkdtempSync(join(tmpdir(), `loopfab-${name}-`))
        context.onTestFinished(() => rmSync(path, { force: true, recursive: true }))

        return path
    }

    const repository = temporary('script-test')
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim()
    git('init', '--quiet', '--initial-branch=main', '--template=')
    git('config', 'user.name', 'Fixture')
    git('config', 'user.email', 'fixture@example.test')
    git('config', 'commit.gpgSign', 'false')
    writeFileSync(join(repository, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n')
    git('add', '--all')
    git('commit', '--quiet', '-m', 'base')

    const input: ScriptInput = {
        repository,
        commit: git('rev-parse', 'HEAD'),
        command: COMMAND,
        image: `fixture@sha256:${'0'.repeat(64)}`,
        timeoutMs: 1000,
        resources: {},
        allow: [],
        dependencies: Option.none(),
    }
    const withDependencies: ScriptInput = {
        ...input,
        dependencies: Option.some({
            root: temporary('dependencies'),
            settings: {
                key: ['pnpm-lock.yaml'],
                cache: ['/opt/pnpm-store'],
                fetch: { command: FETCH_COMMAND, allow: [REGISTRY], timeoutMs: 60_000, resources: {} },
            },
        }),
    }

    return { git, input, withDependencies }
}

const exited = (exitCode: number, stdout = '', stderr = ''): ExecResult => ({
    exitCode,
    stdout,
    stderr,
    stdoutTruncated: false,
    stderrTruncated: false,
})

function sandboxFixture(
    run: Effect.Effect<ExecResult, CommandTimeout> = Effect.succeed(exited(0)),
    fetch: ExecResult = exited(0),
) {
    const fake = makeSandboxFake({
        scripts: ['git', 'true', 'rm', 'sh', 'tar'].map((name) => ({ argv: [name], reply: {} })),
        files: { '/tmp/loopfab-dependencies.tar': '\0'.repeat(1024) },
    })
    const commands: Command[] = []
    const layer = Layer.succeed(Sandbox, {
        ...fake.service,
        create: (spec) =>
            fake.service.create(spec).pipe(
                Effect.map((vm) => ({
                    ...vm,
                    exec: (command: Command) => {
                        if (command.args?.[1] === COMMAND) {
                            commands.push(command)

                            return run
                        }

                        return command.args?.[1] === FETCH_COMMAND ? Effect.succeed(fetch) : vm.exec(command)
                    },
                })),
            ),
    })
    const created = () => fake.events.flatMap((event) => (event._tag === 'Created' ? [event.spec] : []))

    return { layer, commands, created }
}

describe('runScript', () => {
    it.effect('passes on exit 0 and leaves the repository alone', (context) => {
        const { git, input } = scriptFixture(context)
        const vm = sandboxFixture()
        const before = git('for-each-ref')
        const events: RunEvent[] = []

        return Effect.gen(function* () {
            expect(yield* runScript(input)).toEqual({ _tag: 'passed' })
            expect(vm.commands).toMatchObject([{ cmd: 'sh', args: ['-c', COMMAND], cwd: '/work', timeoutMs: 1000 }])
            expect(vm.created()).toMatchObject([{ label: 'script', allow: [] }])
            expect(vm.created()[0]).not.toHaveProperty('secrets')
            expect(git('for-each-ref')).toBe(before)
            expect(git('status', '--short')).toBe('')
            expect(events.map((event) => event.type)).toEqual(['check.started', 'check.ended'])
        }).pipe(
            Effect.provide(vm.layer),
            Effect.provideService(EventReporter, (_source, event) => Effect.sync(() => void events.push(event))),
        )
    })

    it.effect('opens only the allowed hosts', (context) => {
        const { input } = scriptFixture(context)
        const vm = sandboxFixture()

        return Effect.gen(function* () {
            yield* runScript({ ...input, allow: [REGISTRY], resources: { cpus: 2 } })
            expect(vm.created()).toMatchObject([{ allow: [REGISTRY], cpus: 2 }])
        }).pipe(Effect.provide(vm.layer))
    })

    it.effect('fails with the exit code and output', (context) => {
        const { input } = scriptFixture(context)

        return Effect.gen(function* () {
            expect(yield* runScript(input)).toMatchObject({
                _tag: 'failed',
                command: COMMAND,
                check: { _tag: 'exited', exitCode: 2, stdout: '1 high' },
            })
        }).pipe(Effect.provide(sandboxFixture(Effect.succeed(exited(2, '1 high'))).layer))
    })

    it.effect('fails with the output so far on a timeout', (context) => {
        const { input } = scriptFixture(context)
        const timeout = new CommandTimeout({
            vm: 'script',
            command: 'sh',
            timeoutMs: 1000,
            stdout: 'started',
            stderr: '',
        })

        return Effect.gen(function* () {
            expect(yield* runScript(input)).toMatchObject({
                _tag: 'failed',
                check: { _tag: 'timed-out', timeoutMs: 1000, stdout: 'started' },
            })
        }).pipe(Effect.provide(sandboxFixture(Effect.fail(timeout)).layer))
    })

    it.effect('is a station failure when the VM cannot start', (context) => {
        const { input } = scriptFixture(context)
        const layer = Layer.succeed(Sandbox, {
            ...makeSandboxFake().service,
            create: () => Effect.fail(new CreateFailed({ vm: 'script', message: 'no KVM' })),
        })

        return Effect.gen(function* () {
            expect(yield* runScript(input).pipe(Effect.flip)).toMatchObject({ phase: 'check', operation: 'create-vm' })
        }).pipe(Effect.provide(layer))
    })

    it.effect('installs dependencies and reuses the cache', (context) => {
        const { withDependencies } = scriptFixture(context)
        const vm = sandboxFixture()

        return Effect.gen(function* () {
            yield* runScript(withDependencies)
            yield* runScript(withDependencies)
            expect(vm.created().map(({ label }) => label)).toEqual(['dependencies', 'script', 'script'])
            expect(vm.created()[1]!.mounts.map(({ guest }) => guest)).toContain('/loopfab-dependencies')
        }).pipe(Effect.provide(vm.layer))
    })

    it.effect('fails without running the command when the fetch fails', (context) => {
        const { withDependencies } = scriptFixture(context)
        const vm = sandboxFixture(undefined, exited(1, '', 'no such package'))

        return Effect.gen(function* () {
            expect(yield* runScript(withDependencies)).toMatchObject({
                _tag: 'failed',
                command: FETCH_COMMAND,
                check: { exitCode: 1, stderr: 'no such package' },
            })
            expect(vm.commands).toEqual([])
        }).pipe(Effect.provide(vm.layer))
    })
})
