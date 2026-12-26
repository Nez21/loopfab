import { SKILLS_DIRECTORY, makeCodexAgent } from '@loopfab/agent-codex'
import type { BuildInput } from '@loopfab/build'
import type { SandboxSpec } from '@loopfab/sandbox'
import { Clock, Effect, Option } from 'effect'
import type { Redacted } from 'effect'

import type { Prepared } from './preflight.ts'
import { API_KEY_ENV } from './request.ts'
import type { AgentRequest } from './request.ts'
import type { AgentSettings } from './settings.ts'
import { writeSkills } from './skills.ts'

export type GuestNetwork = Pick<AgentRequest, 'dns' | 'dnsAllowPrivate'>

export interface Endpoint {
    readonly endpoint: URL
    readonly key: Redacted.Redacted<string>
}

type Agent = Omit<AgentSettings, 'checkImage'>

const agentVm = (network: GuestNetwork, settings: Agent, access: Endpoint): Omit<SandboxSpec, 'mounts'> => {
    const host = access.endpoint.hostname
    const port = access.endpoint.port === '' ? 443 : Number(access.endpoint.port)

    return {
        label: 'agent',
        image: settings.agentImage,
        ...settings.agentResources,
        allow: [{ host, port }, ...settings.agentAllow],
        secret: { env: API_KEY_ENV, value: access.key, host, headers: ['authorization'] },
        ...Option.match(network.dns, {
            onNone: () => ({}),
            onSome: (nameserver) => ({
                dns: { nameservers: [nameserver], rebindProtection: !network.dnsAllowPrivate },
            }),
        }),
    }
}

export const agentAccess = Effect.fnUntraced(function* (network: GuestNetwork, settings: Agent, access: Endpoint) {
    return {
        agentVm: agentVm(network, settings, access),
        ...(settings.skills !== undefined && {
            agentMounts: [{ host: yield* writeSkills(settings.skills), guest: SKILLS_DIRECTORY }],
        }),
        bindAgent: (vm: Parameters<BuildInput['bindAgent']>[0]) =>
            makeCodexAgent(vm, {
                baseUrl: access.endpoint.href,
                model: settings.model,
                secretEnv: API_KEY_ENV,
                timeoutMs: settings.agentTimeoutMs,
                ...(settings.instructions !== undefined && { instructions: settings.instructions }),
            }),
    }
})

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
        ...(yield* agentAccess(request, settings, prepared)),
        checkImage: settings.checkImage,
    }
})
