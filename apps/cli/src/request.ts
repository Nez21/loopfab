import type { EffortMode } from '@loopfab/review'
import type { Option, Redacted } from 'effect'

export const API_KEY_ENV = 'OPENAI_API_KEY'
export const BASE_URL_ENV = 'OPENAI_BASE_URL'

export interface AgentRequest {
    readonly cwd: string
    readonly issue: string
    readonly baseUrl: string
    readonly key: Option.Option<Redacted.Redacted<string>>
    readonly model: Option.Option<string>
    readonly agentImage: Option.Option<string>
    readonly checkImage: Option.Option<string>
    readonly agentTimeoutSeconds: Option.Option<number>
    readonly dns: Option.Option<string>
    readonly dnsAllowPrivate: boolean
}

export type HostRequest = Pick<AgentRequest, 'baseUrl' | 'key' | 'dns' | 'dnsAllowPrivate'>

export interface RunRequest extends AgentRequest {
    readonly check: {
        readonly command: Option.Option<string>
        readonly timeoutSeconds: Option.Option<number>
    }
    readonly maxRepairs: Option.Option<number>
    readonly feedback: Option.Option<string>
}

export interface SpecRequest extends AgentRequest {
    readonly json?: boolean
    readonly checkTimeoutSeconds: Option.Option<number>
    readonly maxRepairs: Option.Option<number>
    readonly maxQuestionRounds: Option.Option<number>
    readonly finalReview?: true
    readonly answers: Option.Option<string>
}

export interface ReviewRequest extends HostRequest {
    readonly cwd: string
    readonly id: string
    readonly model: Option.Option<string>
    readonly agentImage: Option.Option<string>
    readonly agentTimeoutSeconds: Option.Option<number>
    readonly rounds: Option.Option<number>
    readonly effort: Option.Option<EffortMode>
}

export interface VerifyRequest extends HostRequest {
    readonly cwd: string
    readonly id: string
    readonly model: Option.Option<string>
    readonly agentImage: Option.Option<string>
    readonly checkImage: Option.Option<string>
    readonly agentTimeoutSeconds: Option.Option<number>
    readonly acceptance: {
        readonly command: Option.Option<string>
        readonly timeoutSeconds: Option.Option<number>
    }
    readonly maxRepairs: Option.Option<number>
}

export interface ScoreRequest extends HostRequest {
    readonly cwd: string
    readonly id: string
    readonly model: Option.Option<string>
    readonly agentImage: Option.Option<string>
    readonly agentTimeoutSeconds: Option.Option<number>
    readonly scorers: readonly string[]
    readonly issue: Option.Option<string>
}
