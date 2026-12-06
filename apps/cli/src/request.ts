import type { Option, Redacted } from 'effect'

export const API_KEY_ENV = 'OPENAI_API_KEY'
export const BASE_URL_ENV = 'OPENAI_BASE_URL'

export interface RunRequest {
    readonly cwd: string
    readonly issue: string
    readonly check: { readonly command: string; readonly timeoutMs: number }
    readonly baseUrl: string
    readonly model: string
    readonly key: Option.Option<Redacted.Redacted<string>>
    readonly agentImage: string
    readonly checkImage: Option.Option<string>
    readonly agentTimeoutMs: number
    readonly maxRepairs: number
    readonly dns: Option.Option<string>
    readonly dnsAllowPrivate: boolean
}
