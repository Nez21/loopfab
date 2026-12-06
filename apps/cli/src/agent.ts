import { makeCodexAgent } from '@loopfab/agent-codex'
import type { BuildInput } from '@loopfab/build'
import type { SandboxSpec } from '@loopfab/sandbox'
import { Clock, Effect, Option } from 'effect'

import type { Prepared } from './preflight.ts'
import { API_KEY_ENV } from './request.ts'
import type { AgentRequest } from './request.ts'
import type { AgentSettings } from './settings.ts'

const agentVm = (request: AgentRequest, settings: AgentSettings, prepared: Prepared): Omit<SandboxSpec, 'mounts'> => {
    const host = prepared.endpoint.hostname
    const port = prepared.endpoint.port === '' ? 443 : Number(prepared.endpoint.port)

    return {
        label: 'agent',
        image: settings.agentImage,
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

export const attemptInput = Effect.fnUntraced(function* (
    request: AgentRequest,
    settings: AgentSettings,
    prepared: Prepared,
    message: string,
) {
    const seconds = Math.floor((yield* Clock.currentTimeMillis) / 1000)

    return {
        repository: prepared.repository,
        base: prepared.base,
        workItem: prepared.workItem,
        identity: { ...prepared.author, timestamp: seconds },
        message,
        agentVm: agentVm(request, settings, prepared),
        bindAgent: (vm: Parameters<BuildInput['bindAgent']>[0]) =>
            makeCodexAgent(vm, {
                baseUrl: prepared.endpoint.href,
                model: settings.model,
                secretEnv: API_KEY_ENV,
                timeoutMs: settings.agentTimeoutMs,
            }),
        checkImage: settings.checkImage,
    }
})
