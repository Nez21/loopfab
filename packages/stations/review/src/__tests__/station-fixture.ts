import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'

import { AgentError, Quota } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { CreateFailed, Sandbox } from '@loopfab/sandbox'
import type { SandboxSpec, Vm } from '@loopfab/sandbox'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Effect, Layer, Option, Redacted, Stream } from 'effect'
import type { TestContext } from 'vitest'

import type { ReviewInput } from '../index.ts'

import { repositoryFixture } from './fixture.ts'
import type { Files } from './fixture.ts'

export type Reply = 'none' | 'quota' | 'agent-error' | { readonly report: unknown } | { readonly raw: string }

export interface Turn {
    readonly label: string
    readonly prompt: string
    readonly mounts: readonly { readonly host: string; readonly guest: string }[]
    readonly inputs: Readonly<Record<string, string>>
}

const SOLO_PLUS = { mode: 'auto', sensitive: ['**'] } as const
export const LED = { mode: 'led', sensitive: [] } as const

const AGENT_VM: Omit<SandboxSpec, 'mounts'> = {
    label: 'agent',
    image: 'example.test/agent@sha256:' + 'a'.repeat(64),
    env: {},
    allow: [{ host: 'api.example.test', port: 443 }],
    secret: { env: 'OPENAI_API_KEY', value: Redacted.make('secret'), host: 'api.example.test' },
}

const readTree = (root: string): Record<string, string> => {
    const files: Record<string, string> = {}

    const walk = (directory: string) => {
        for (const name of readdirSync(directory)) {
            const path = join(directory, name)

            if (statSync(path).isDirectory()) {
                walk(path)
            } else {
                files[relative(root, path)] = readFileSync(path, 'utf8')
            }
        }
    }

    if (existsSync(root)) {
        walk(root)
    }

    return files
}

const encoder = new TextEncoder()

const keepAll = (): Reply => ({ report: { dropped: [] } })

const conforms = (): Reply => ({ report: { findings: [] } })

const reportName = (vm: string) => {
    if (vm.startsWith('review-lead')) {
        return 'loopfab-lead.json'
    }

    if (vm.startsWith('review-judge')) {
        return 'loopfab-judge.json'
    }

    if (vm.startsWith('review-conformance')) {
        return 'loopfab-conformance.json'
    }

    if (vm.startsWith('review-aggregate')) {
        return 'loopfab-aggregate.json'
    }

    return /^review-g\d+-filter-/.test(vm) ? 'loopfab-filter.json' : 'loopfab-review.json'
}

export function stationFixture(
    context: TestContext,
    options: {
        readonly base?: Files
        readonly transcript?: boolean
        readonly reply: (turn: Turn, index: number) => Reply
        readonly filter?: (turn: Turn, index: number) => Reply
        readonly conformance?: (turn: Turn, index: number) => Reply
        readonly aggregate?: (turn: Turn, index: number) => Reply
        readonly lead?: (turn: Turn, index: number) => Reply
        readonly judge?: (turn: Turn, index: number) => Reply
        readonly unavailable?: boolean
    },
) {
    const fixture = repositoryFixture(context, { 'README.md': 'readme\n', ...options.base })
    const turns: Turn[] = []
    const filters: Turn[] = []
    const conformances: Turn[] = []
    const aggregates: Turn[] = []
    const leads: Turn[] = []
    const judges: Turn[] = []
    const reports = new Map<string, string>()
    const fake = makeSandboxFake({ scripts: [{ argv: [], reply: {} }] })
    const withReport = (vm: Vm): Vm => ({
        ...vm,
        listDirectory: (path) => {
            const report = reports.get(vm.name)

            return report === undefined || path !== '/tmp'
                ? vm.listDirectory(path)
                : Effect.succeed([
                      {
                          name: reportName(vm.name),
                          size: Buffer.byteLength(report),
                          kind: 'file' as const,
                      },
                  ])
        },
        readFile: (path) => {
            const report = reports.get(vm.name)

            return report !== undefined && dirname(path) === '/tmp' && basename(path).startsWith('loopfab-')
                ? Stream.make(encoder.encode(report))
                : vm.readFile(path)
        },
    })
    const sandbox = Layer.succeed(Sandbox, {
        ...fake.service,
        create: (spec) =>
            options.unavailable === true
                ? Effect.fail(new CreateFailed({ vm: spec.label, message: 'no capacity' }))
                : fake.service.create(spec).pipe(Effect.map(withReport)),
    })

    const routeOf = (label: string): [Turn[], (turn: Turn, index: number) => Reply] => {
        if (/^review-g\d+-filter$/.test(label)) {
            return [filters, options.filter ?? keepAll]
        }

        if (label === 'review-conformance') {
            return [conformances, options.conformance ?? conforms]
        }

        if (label === 'review-aggregate') {
            return [aggregates, options.aggregate ?? (() => 'none')]
        }

        if (label === 'review-lead') {
            return [leads, options.lead ?? (() => 'none')]
        }

        if (label === 'review-judge') {
            return [judges, options.judge ?? (() => 'none')]
        }

        return [turns, options.reply]
    }

    const bindAgent = (vm: Vm) =>
        makeAgentFake((prompt, transcript) =>
            Effect.suspend((): Effect.Effect<void, Quota | AgentError> => {
                const inputs = vm.mounts.find((mount) => mount.guest === '/tmp/loopfab-review-input')
                const turn: Turn = {
                    label: vm.name.replace(/-[^-]+$/, ''),
                    prompt,
                    mounts: vm.mounts,
                    inputs: inputs === undefined ? {} : readTree(inputs.host),
                }
                const [log, respond] = routeOf(turn.label)
                log.push(turn)
                const reply = respond(turn, log.length - 1)

                if (reply === 'quota') {
                    return Effect.fail(new Quota())
                }

                if (reply === 'agent-error') {
                    return Effect.fail(new AgentError({ reason: 'turn-failed', exitCode: 1 }))
                }

                if (reply !== 'none') {
                    reports.set(vm.name, 'raw' in reply ? reply.raw : JSON.stringify(reply.report))
                }

                return options.transcript
                    ? (transcript?.({
                          type: 'agent.message',
                          data: { itemId: 'reviewing', text: turn.label },
                      }) ?? Effect.void)
                    : Effect.void
            }),
        )
    const reviewInput = (head: string, overrides: Partial<ReviewInput> = {}): ReviewInput => ({
        ...fixture.input(head),
        id: 'fix-widget',
        rounds: 1,
        conformance: Option.none(),
        effort: SOLO_PLUS,
        agentVm: AGENT_VM,
        bindAgent,
        ...overrides,
    })

    return {
        ...fixture,
        turns,
        filters,
        conformances,
        aggregates,
        leads,
        judges,
        sandbox,
        events: fake.events,
        reviewInput,
    }
}
