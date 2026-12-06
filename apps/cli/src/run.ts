import { join } from 'node:path'

import { makeCodexAgent } from '@loopfab/agent-codex'
import type { BuildFailure, BuildInput, BuildOutcome } from '@loopfab/build'
import type { Sandbox, SandboxSpec } from '@loopfab/sandbox'
import { Clock, DateTime, Effect, Option } from 'effect'

import { preflight } from './preflight.ts'
import type { Prepared } from './preflight.ts'
import { writeReport } from './report.ts'
import type { RunResult } from './report.ts'
import { API_KEY_ENV } from './request.ts'
import type { RunRequest } from './request.ts'

export type Build = (input: BuildInput) => Effect.Effect<BuildOutcome, BuildFailure, Sandbox>

const agentVm = (request: RunRequest, prepared: Prepared): Omit<SandboxSpec, 'mounts'> => {
    const host = prepared.endpoint.hostname
    const port = prepared.endpoint.port === '' ? 443 : Number(prepared.endpoint.port)

    return {
        label: 'agent',
        image: request.agentImage,
        allow: [{ host, port }],
        secret: { env: API_KEY_ENV, value: prepared.key, host },
        ...Option.match(request.dns, {
            onNone: () => ({}),
            onSome: (nameserver) => ({
                dns: { nameservers: [nameserver], rebindProtection: !request.dnsAllowPrivate },
            }),
        }),
    }
}

const stamp = (now: DateTime.Utc) => DateTime.formatIso(now).replaceAll(/[-:]|\.\d+/g, '')

export const runIssue = Effect.fn('cli.run')(function* (request: RunRequest, build: Build) {
    const prepared = yield* preflight(request)
    const now = yield* DateTime.now
    const seconds = Math.floor((yield* Clock.currentTimeMillis) / 1000)

    const result: RunResult = yield* build({
        repository: prepared.repository,
        base: prepared.base,
        workItem: prepared.workItem,
        identity: { ...prepared.author, timestamp: seconds },
        message: `loopfab: ${prepared.workItem.id}`,
        agentVm: agentVm(request, prepared),
        bindAgent: (vm) =>
            makeCodexAgent(vm, {
                baseUrl: prepared.endpoint.href,
                model: request.model,
                secretEnv: API_KEY_ENV,
                timeoutMs: request.agentTimeoutMs,
            }),
        checkImage: Option.getOrElse(request.checkImage, () => request.agentImage),
        check: request.check,
        maxRepairs: request.maxRepairs,
    }).pipe(
        Effect.map((outcome) => ({ _tag: 'finished', outcome }) as const),
        Effect.catchTag('BuildFailure', (failure) => Effect.succeed({ _tag: 'failed', failure } as const)),
    )

    const directory = join(prepared.gitDirectory, 'loopfab', 'runs', `${prepared.workItem.id}-${stamp(now)}`)
    const report = yield* writeReport(directory, result)

    return { result, report }
})
