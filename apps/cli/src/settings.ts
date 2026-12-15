import { DEFAULT_FETCH_TIMEOUT_SECONDS, defaultCacheRoot } from '@loopfab/dependencies'
import type { DependencyInput } from '@loopfab/dependencies'
import type { EffortMode, EffortSettings } from '@loopfab/review'
import type { AllowedHost } from '@loopfab/sandbox'
import { Effect, Option } from 'effect'

import { CONFIG_PATH, dependencyChangesOf, hasAgentNetwork, protectedOf, required } from './config.ts'
import type { RepositoryConfig } from './config.ts'
import type { AgentRequest, ReviewRequest, RunRequest, SpecRequest, VerifyRequest } from './request.ts'

export const DEFAULTS = {
    agentTimeoutSeconds: 1800,
    specCheckTimeoutSeconds: 300,
    buildCheckTimeoutSeconds: 600,
    maxRepairs: 2,
    maxQuestionRounds: 3,
    reviewRounds: 2,
    reviewEffort: 'auto',
    acceptanceTimeoutSeconds: 600,
    verifyMaxRepairs: 1,
    acceptancePaths: [
        '**/__tests__/**',
        '**/test/**',
        '**/tests/**',
        '**/*.test.*',
        '**/*.spec.*',
        '**/*_test.*',
        '**/test_*',
    ],
} as const

interface VmResources {
    readonly cpus?: number
    readonly memoryMib?: number
}

export interface AgentSettings {
    readonly model: string
    readonly agentImage: string
    readonly agentTimeoutMs: number
    readonly agentResources: VmResources
    // Hosts agent VMs reach besides the model host: `dependencies.fetch.allow` when `agentNetwork` is on.
    readonly agentAllow: readonly AllowedHost[]
    readonly checkImage: string
}

interface PathRules {
    readonly protected: readonly string[]
    readonly dependencyKey: readonly string[]
}

interface BuildSettings {
    readonly agent: AgentSettings
    readonly check: { readonly command: string; readonly timeoutMs: number; readonly resources: VmResources }
    readonly maxRepairs: number
    readonly paths: PathRules
    readonly dependencies: Option.Option<DependencyInput>
}

// Under `deny` the key files are protected; otherwise their changes are reported.
export const pathRulesOf = (config: RepositoryConfig): PathRules => {
    const key = config.dependencies?.key ?? []
    const isDenied = dependencyChangesOf(config) === 'deny'

    return {
        protected: [...protectedOf(config), ...(isDenied ? key : [])],
        dependencyKey: isDenied ? [] : key,
    }
}

interface SpecSettings {
    readonly agent: AgentSettings
    readonly checkTimeoutMs: number
    readonly maxRepairs: number
    readonly maxQuestionRounds: number
}

const sources = (flag: string, variable: Option.Option<string>, key: string) => {
    const all = [flag, ...Option.toArray(variable), `${key} in ${CONFIG_PATH}`]

    return `${all.slice(0, -1).join(', ')} or ${all.at(-1)}`
}

const missing = (what: string, flag: string, variable: Option.Option<string>, key: string) =>
    `set the ${what} with ${sources(flag, variable, key)}`

const configured = <A>(value: A | undefined): Option.Option<A> => Option.fromUndefinedOr(value)

const resolve = <A>(flag: Option.Option<A>, config: A | undefined, fallback: A): A =>
    Option.getOrElse(
        Option.orElse(flag, () => configured(config)),
        () => fallback,
    )

const resourcesOf = (size: VmResources | undefined): VmResources => ({
    ...(size?.cpus !== undefined && { cpus: size.cpus }),
    ...(size?.memoryMib !== undefined && { memoryMib: size.memoryMib }),
})

// `host:port` entries, already checked by the config schema.
const allowOf = (entries: readonly string[]): AllowedHost[] =>
    entries.map((entry) => {
        const colon = entry.lastIndexOf(':')

        return { host: entry.slice(0, colon), port: Number(entry.slice(colon + 1)) }
    })

const dependencyInputOf = (config: RepositoryConfig): Option.Option<DependencyInput> =>
    Option.map(Option.fromUndefinedOr(config.dependencies), (dependencies) => ({
        root: defaultCacheRoot(),
        settings: {
            key: dependencies.key,
            cache: dependencies.cache,
            fetch: {
                command: dependencies.fetch.command,
                allow: allowOf(dependencies.fetch.allow),
                timeoutMs: (dependencies.fetch.timeoutSeconds ?? DEFAULT_FETCH_TIMEOUT_SECONDS) * 1000,
                resources: resourcesOf(dependencies.fetch),
            },
        },
    }))

const agentSettings = Effect.fnUntraced(function* (
    request: Pick<AgentRequest, 'model' | 'agentImage' | 'agentTimeoutSeconds'> &
        Partial<Pick<AgentRequest, 'checkImage'>>,
    config: RepositoryConfig,
    checkImage?: string,
) {
    const model = yield* required(
        [request.model, configured(config.agent?.model)],
        missing('model', '--model', Option.some('LOOPFAB_MODEL'), 'agent.model'),
    )
    const agentImage = yield* required(
        [request.agentImage, configured(config.agent?.image)],
        missing('agent image', '--agent-image', Option.some('LOOPFAB_AGENT_IMAGE'), 'agent.image'),
    )

    return {
        model,
        agentImage,
        agentTimeoutMs:
            resolve(request.agentTimeoutSeconds, config.agent?.timeoutSeconds, DEFAULTS.agentTimeoutSeconds) * 1000,
        agentResources: resourcesOf(config.agent),
        agentAllow: hasAgentNetwork(config) ? allowOf(config.dependencies?.fetch.allow ?? []) : [],
        checkImage: resolve(request.checkImage ?? Option.none(), checkImage, agentImage),
    } satisfies AgentSettings
})

export const specSettings = Effect.fnUntraced(function* (request: SpecRequest, config: RepositoryConfig) {
    const spec = config.spec

    return {
        agent: yield* agentSettings(request, config, spec?.check?.image),
        checkTimeoutMs:
            resolve(request.checkTimeoutSeconds, spec?.check?.timeoutSeconds, DEFAULTS.specCheckTimeoutSeconds) * 1000,
        maxRepairs: resolve(request.maxRepairs, spec?.maxRepairs, DEFAULTS.maxRepairs),
        maxQuestionRounds: resolve(request.maxQuestionRounds, spec?.maxQuestionRounds, DEFAULTS.maxQuestionRounds),
    } satisfies SpecSettings
})

export const buildSettings = Effect.fnUntraced(function* (request: RunRequest, config: RepositoryConfig) {
    const check = config.build?.check

    return {
        agent: yield* agentSettings(request, config, check?.image),
        check: {
            command: yield* required(
                [request.check.command, configured(check?.command)],
                missing('check command', '--check', Option.none(), 'build.check.command'),
            ),
            timeoutMs:
                resolve(request.check.timeoutSeconds, check?.timeoutSeconds, DEFAULTS.buildCheckTimeoutSeconds) * 1000,
            resources: resourcesOf(check),
        },
        maxRepairs: resolve(request.maxRepairs, config.build?.maxRepairs, DEFAULTS.maxRepairs),
        paths: pathRulesOf(config),
        dependencies: dependencyInputOf(config),
    } satisfies BuildSettings
})

export const effortOf = (effort: Option.Option<EffortMode>, config: RepositoryConfig): EffortSettings => ({
    mode: resolve(effort, config.review?.effort, DEFAULTS.reviewEffort),
    sensitive: config.review?.sensitive ?? [],
})

export const reviewSettings = Effect.fnUntraced(function* (request: ReviewRequest, config: RepositoryConfig) {
    return {
        agent: yield* agentSettings(request, config),
        rounds: resolve(request.rounds, config.review?.rounds, DEFAULTS.reviewRounds),
        effort: effortOf(request.effort, config),
    }
})

export const verifySettings = Effect.fnUntraced(function* (request: VerifyRequest, config: RepositoryConfig) {
    const acceptance = config.verify?.acceptance

    return {
        agent: yield* agentSettings(request, config, acceptance?.image ?? config.build?.check?.image),
        acceptance: {
            command: yield* required(
                [request.acceptance.command, configured(acceptance?.command)],
                missing('acceptance test command', '--acceptance', Option.none(), 'verify.acceptance.command'),
            ),
            paths: acceptance?.paths ?? DEFAULTS.acceptancePaths,
            timeoutMs:
                resolve(
                    request.acceptance.timeoutSeconds,
                    acceptance?.timeoutSeconds,
                    DEFAULTS.acceptanceTimeoutSeconds,
                ) * 1000,
            resources: resourcesOf(acceptance),
        },
        maxRepairs: resolve(request.maxRepairs, config.verify?.maxRepairs, DEFAULTS.verifyMaxRepairs),
        dependencies: dependencyInputOf(config),
    }
})
