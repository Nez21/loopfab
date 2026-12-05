import type { AllowedHost } from './spec.ts'

export interface EgressPolicy {
    readonly defaultEgress: 'deny'
    readonly defaultIngress: 'deny'
    readonly rules: readonly {
        readonly direction: 'egress'
        readonly destination: { readonly kind: 'domain'; readonly domain: string }
        readonly protocols: readonly ('tcp' | 'udp')[]
        readonly ports: readonly { readonly start: number; readonly end: number }[]
        readonly action: 'allow'
    }[]
}

export const egressPolicy = (allow: readonly AllowedHost[]): EgressPolicy => ({
    defaultEgress: 'deny',
    defaultIngress: 'deny',
    rules: allow.map(
        ({ host, port }) =>
            ({
                direction: 'egress',
                destination: { kind: 'domain', domain: host },
                protocols: ['tcp'],
                ports: [{ start: port, end: port }],
                action: 'allow',
            }) as const,
    ),
})

export const interceptedPorts = (allow: readonly AllowedHost[]): number[] => [
    ...new Set(allow.map((allowed) => allowed.port)),
]
