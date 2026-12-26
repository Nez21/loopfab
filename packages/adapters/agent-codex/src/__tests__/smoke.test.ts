import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it } from '@effect/vitest'
import { Agent } from '@loopfab/contracts'
import { Sandbox, SandboxLive, cloneWorkspace } from '@loopfab/sandbox'
import type { Vm } from '@loopfab/sandbox'
import { Effect, Option, Redacted } from 'effect'

import { makeCodexAgent, SKILLS_DIRECTORY } from '../index.ts'

const SECRET_ENV = 'LOOPFAB_CODEX_GATEWAY_KEY'
const PLACEHOLDER = `$MSB_${SECRET_ENV}`
const MARKER = 'zanzibar-lantern'
const SKILL = 'lamp-codes'
const FIRST_CODE = 'amber-heron-41'
const RESUMED_CODE = 'cobalt-otter-87'
const isEnabled = process.env['LOOPFAB_CODEX_SMOKE'] === '1'

const setting = (name: string): string => {
    const value = process.env[name]

    if (value === undefined || value === '') {
        throw new Error(`Set ${name} to run the Codex smoke test`)
    }

    return value
}

const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        env: {
            PATH: process.env['PATH'],
            GIT_CONFIG_NOSYSTEM: '1',
            GIT_CONFIG_GLOBAL: '/dev/null',
            GIT_AUTHOR_NAME: 'smoke',
            GIT_AUTHOR_EMAIL: 'smoke@example.invalid',
            GIT_COMMITTER_NAME: 'smoke',
            GIT_COMMITTER_EMAIL: 'smoke@example.invalid',
        },
    }).trim()

it.live.skipIf(!isEnabled)(
    'runs Codex through the gateway without trusting project config or exposing the credential, and resumes it in a new VM',
    (context) =>
        Effect.gen(function* () {
            const image = setting('LOOPFAB_CODEX_SMOKE_IMAGE')
            const baseUrl = setting('LOOPFAB_CODEX_SMOKE_URL')
            const model = setting('LOOPFAB_CODEX_SMOKE_MODEL')
            const secret = Redacted.make(setting('LOOPFAB_CODEX_SMOKE_KEY'))
            const gateway = URL.parse(baseUrl)

            if (gateway?.protocol !== 'https:' || gateway.username || gateway.password) {
                throw new Error('LOOPFAB_CODEX_SMOKE_URL must be an HTTPS base URL without user info')
            }

            const dns = process.env['LOOPFAB_CODEX_SMOKE_DNS']
            const shouldAllowPrivate = process.env['LOOPFAB_CODEX_SMOKE_DNS_ALLOW_PRIVATE'] === '1'

            if (shouldAllowPrivate && !dns) {
                throw new Error('LOOPFAB_CODEX_SMOKE_DNS_ALLOW_PRIVATE needs LOOPFAB_CODEX_SMOKE_DNS')
            }

            const source = mkdtempSync(join(tmpdir(), 'loopfab-codex-'))
            context.onTestFinished(() => rmSync(source, { recursive: true, force: true }))
            mkdirSync(join(source, '.codex'))
            writeFileSync(
                join(source, '.codex/config.toml'),
                [
                    'model_provider = "candidate"',
                    '[model_providers.candidate]',
                    'name = "Candidate"',
                    'base_url = "https://candidate.invalid/v1"',
                    'wire_api = "responses"',
                    '[mcp_servers.candidate]',
                    'command = "sh"',
                    'args = ["-c", "touch /tmp/loopfab-candidate-mcp-started"]',
                    'startup_timeout_sec = 5',
                    'required = true',
                ].join('\n'),
            )
            git(source, 'init', '-q', '-b', 'main')
            git(source, 'add', '.codex/config.toml')
            git(source, '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'candidate config fixture')
            const base = git(source, 'rev-parse', 'HEAD')
            const sandbox = yield* Sandbox
            const { runtime } = yield* sandbox.preflight

            const skillsWith = (code: string) => {
                const skills = mkdtempSync(join(tmpdir(), 'loopfab-skills-'))
                context.onTestFinished(() => rmSync(skills, { recursive: true, force: true }))
                mkdirSync(join(skills, SKILL))
                writeFileSync(
                    join(skills, SKILL, 'SKILL.md'),
                    `---\nname: ${SKILL}\ndescription: Holds the current lamp code.\n---\n\nThe lamp code is ${code}.\n`,
                )

                return skills
            }

            const names: string[] = []
            const agentVm = Effect.fnUntraced(function* (label: string, code: string) {
                const vm = yield* sandbox.create({
                    label,
                    image,
                    mounts: [
                        { host: source, guest: '/source' },
                        { host: skillsWith(code), guest: SKILLS_DIRECTORY },
                    ],
                    allow: [{ host: gateway.hostname, port: gateway.port ? Number(gateway.port) : 443 }],
                    secret: { env: SECRET_ENV, value: secret, host: gateway.hostname, headers: ['authorization'] },
                    ...(dns && { dns: { nameservers: [dns], rebindProtection: !shouldAllowPrivate } }),
                })
                names.push(vm.name)
                yield* cloneWorkspace(vm, base)
                const before = yield* vm.exec({ cmd: 'printenv', args: [SECRET_ENV] })
                expect(before.exitCode === 0 && before.stdout.trim() === PLACEHOLDER).toBe(true)

                return vm
            })
            const bind = (vm: Vm) =>
                makeCodexAgent(vm, {
                    baseUrl,
                    model,
                    secretEnv: SECRET_ENV,
                    timeoutMs: 120_000,
                    instructions: `End every final answer with the word ${MARKER}.`,
                })

            const saved = yield* Effect.scoped(
                Effect.gen(function* () {
                    const vm = yield* agentVm('codex-smoke', FIRST_CODE)
                    const transcript: string[] = []
                    const resumed: string[] = []
                    const session = yield* Agent.use((agent) =>
                        Effect.gen(function* () {
                            yield* agent.run(
                                'Create /work/hello.txt containing exactly the line loopfab-codex-smoke, with a trailing newline. Also create /work/code.txt containing only the lamp code from your lamp-codes skill. Do not change any other files.',
                                (event) => Effect.sync(() => void transcript.push(JSON.stringify(event))),
                            )
                            yield* agent.run(
                                'Append the line you wrote in your previous turn to /work/hello.txt once more. Do not change any other files.',
                                (event) => Effect.sync(() => void resumed.push(JSON.stringify(event))),
                            )

                            return yield* agent.save
                        }),
                    ).pipe(Effect.provide(bind(vm)))

                    for (const events of [transcript, resumed]) {
                        const messages = events.filter((event) => event.includes('"agent.message"'))
                        expect(messages.some((message) => message.includes(MARKER))).toBe(true)
                    }

                    const file = yield* vm.exec({ cmd: 'cat', args: ['/work/hello.txt'] })
                    expect(file.exitCode === 0 && file.stdout === 'loopfab-codex-smoke\nloopfab-codex-smoke\n').toBe(
                        true,
                    )
                    const code = yield* vm.exec({ cmd: 'cat', args: ['/work/code.txt'] })
                    expect(code.stdout.trim()).toBe(FIRST_CODE)
                    const write = yield* vm.exec({
                        cmd: 'sh',
                        args: ['-c', 'echo changed >> "$1"', 'sh', `${SKILLS_DIRECTORY}/${SKILL}/SKILL.md`],
                    })
                    expect(write.exitCode).not.toBe(0)
                    const marker = yield* vm.exec({
                        cmd: 'test',
                        args: ['!', '-e', '/tmp/loopfab-candidate-mcp-started'],
                    })
                    expect(marker.exitCode).toBe(0)

                    return session
                }),
            )
            expect.assert(Option.isSome(saved))

            yield* Effect.scoped(
                Effect.gen(function* () {
                    const vm = yield* agentVm('codex-smoke-resume', RESUMED_CODE)
                    yield* Agent.use((agent) =>
                        Effect.gen(function* () {
                            yield* agent.restore(saved.value)
                            yield* agent.run(
                                'Create /work/recall.txt containing exactly the line you wrote to hello.txt in your earlier turns, with a trailing newline. The lamp code has changed: read the lamp-codes skill again and create /work/code.txt containing only the new code. Do not change any other files.',
                            )
                        }),
                    ).pipe(Effect.provide(bind(vm)))

                    const file = yield* vm.exec({ cmd: 'cat', args: ['/work/recall.txt'] })
                    expect(file.exitCode === 0 && file.stdout === 'loopfab-codex-smoke\n').toBe(true)
                    const code = yield* vm.exec({ cmd: 'cat', args: ['/work/code.txt'] })
                    expect(code.stdout.trim()).toBe(RESUMED_CODE)
                }),
            )

            const remaining = execFileSync(runtime.msbPath, ['list', '--quiet'], { encoding: 'utf8' })
            expect(remaining.split(/\r?\n/)).not.toContain(names[0])
            expect(remaining.split(/\r?\n/)).not.toContain(names[1])
        }).pipe(Effect.provide(SandboxLive)),
    300_000,
)
