import { DEFAULT_FETCH_TIMEOUT_SECONDS, defaultCacheRoot } from '@loopfab/dependencies'
import type { DependencyInput } from '@loopfab/dependencies'
import type { EffortMode, EffortSettings } from '@loopfab/review'
import type { AllowedHost } from '@loopfab/sandbox'
import { Effect, Option } from 'effect'

import { CONFIG_PATH, dependencyChangesOf, hasAgentNetwork, protectedOf, required } from './config.ts'
import type { RepositoryConfig } from './config.ts'
import type { AgentStage, StageInstructions } from './instructions.ts'
import type { AgentRequest, ReviewRequest, RunRequest, ScoreRequest, SpecRequest, VerifyRequest } from './request.ts'
import type { SkillFile, StageSkills } from './skills.ts'
import { noteModel } from './telemetry.ts'
import type { ScriptStep } from './workflow.ts'

export const DEFAULTS = {
    agentTimeoutSeconds: 1800,
    specCheckTimeoutSeconds: 300,
    buildCheckTimeoutSeconds: 600,
    maxRepairs: 2,
    maxQuestionRounds: 3,
    reviewRounds: 2,
    fixSeverity: 'medium' as const,
    reviewEffort: 'auto',
    acceptanceTimeoutSeconds: 600,
    scriptTimeoutSeconds: 600,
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
    readonly agentAllow: readonly AllowedHost[]
    readonly checkImage: string
    readonly instructions?: string
    readonly skills?: readonly SkillFile[]
}

export interface SettingsSource {
    readonly config: RepositoryConfig
    readonly instructions: StageInstructions
    readonly skills: StageSkills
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

const missing = (what: string, flag: string, variable: Option.Option<string>, keys: readonly string[]) => {
    const sources = [flag, ...Option.toArray(variable), ...keys]

    return `set the ${what} with ${sources.slice(0, -1).join(', ')} or ${sources.at(-1)} in ${CONFIG_PATH}`
}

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

const agentAllowOf = (config: RepositoryConfig, allow: readonly string[] | undefined) =>
    allowOf(allow ?? (hasAgentNetwork(config) ? (config.dependencies?.fetch.allow ?? []) : []))

const agentSettings = Effect.fnUntraced(function* (
    stage: AgentStage | 'score',
    request: Pick<AgentRequest, 'model' | 'agentImage' | 'agentTimeoutSeconds'> &
        Partial<Pick<AgentRequest, 'checkImage'>>,
    { config, instructions, skills }: SettingsSource,
    checkImage?: string,
) {
    const agent = { ...config.agent, ...config[stage]?.agent }
    const text = stage === 'score' ? undefined : instructions[stage]
    const files = stage === 'score' ? undefined : skills[stage]
    const model = yield* required(
        [request.model, configured(agent.model)],
        missing('model', '--model', Option.some('LOOPFAB_MODEL'), [`${stage}.agent.model`, 'agent.model']),
    )
    const agentImage = yield* required(
        [request.agentImage, configured(agent.image)],
        missing('agent image', '--agent-image', Option.some('LOOPFAB_AGENT_IMAGE'), [
            `${stage}.agent.image`,
            'agent.image',
        ]),
    )
    yield* noteModel(stage, model)

    return {
        model,
        agentImage,
        agentTimeoutMs: resolve(request.agentTimeoutSeconds, agent.timeoutSeconds, DEFAULTS.agentTimeoutSeconds) * 1000,
        agentResources: resourcesOf(agent),
        agentAllow: agentAllowOf(config, agent.allow),
        checkImage: resolve(request.checkImage ?? Option.none(), checkImage, agentImage),
        ...(text !== undefined && { instructions: text }),
        ...(files !== undefined && { skills: files }),
    } satisfies AgentSettings
})

export const specSettings = Effect.fnUntraced(function* (request: SpecRequest, source: SettingsSource) {
    const { config } = source
    const spec = config.spec

    return {
        agent: yield* agentSettings('spec', request, source, spec?.check?.image),
        checkTimeoutMs:
            resolve(request.checkTimeoutSeconds, spec?.check?.timeoutSeconds, DEFAULTS.specCheckTimeoutSeconds) * 1000,
        maxRepairs: resolve(request.maxRepairs, spec?.maxRepairs, DEFAULTS.maxRepairs),
        maxQuestionRounds: resolve(request.maxQuestionRounds, spec?.maxQuestionRounds, DEFAULTS.maxQuestionRounds),
    } satisfies SpecSettings
})

export const buildSettings = Effect.fnUntraced(function* (request: RunRequest, source: SettingsSource) {
    const { config } = source
    const check = config.build?.check

    return {
        agent: yield* agentSettings('build', request, source, check?.image),
        check: {
            command: yield* required(
                [request.check.command, configured(check?.command)],
                missing('check command', '--check', Option.none(), ['build.check.command']),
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

export const scriptSettings = (step: ScriptStep, build: BuildSettings) => ({
    command: step.script,
    image: step.image ?? build.agent.checkImage,
    timeoutMs: (step.timeoutSeconds ?? DEFAULTS.scriptTimeoutSeconds) * 1000,
    resources: resourcesOf(step),
    allow: allowOf(step.allow ?? []),
    dependencies: build.dependencies,
})

export const checkSettings = Effect.fnUntraced(function* (command: string, config: RepositoryConfig) {
    const check = config.build?.check

    return {
        command,
        image: yield* required(
            [configured(check?.image), configured(config.build?.agent?.image), configured(config.agent?.image)],
            `set the check image with build.check.image or agent.image in ${CONFIG_PATH}`,
        ),
        timeoutMs: (check?.timeoutSeconds ?? DEFAULTS.buildCheckTimeoutSeconds) * 1000,
        resources: resourcesOf(check),
        allow: [],
        dependencies: dependencyInputOf(config),
    }
})

export const effortOf = (effort: Option.Option<EffortMode>, config: RepositoryConfig): EffortSettings => ({
    mode: resolve(effort, config.review?.effort, DEFAULTS.reviewEffort),
    sensitive: config.review?.sensitive ?? [],
})

export const reviewSettings = Effect.fnUntraced(function* (request: ReviewRequest, source: SettingsSource) {
    const { config } = source

    return {
        agent: yield* agentSettings('review', request, source),
        rounds: resolve(request.rounds, config.review?.rounds, DEFAULTS.reviewRounds),
        fixSeverity: config.review?.fixSeverity ?? DEFAULTS.fixSeverity,
        effort: effortOf(request.effort, config),
    }
})

export const verifySettings = Effect.fnUntraced(function* (request: VerifyRequest, source: SettingsSource) {
    const { config } = source
    const acceptance = config.verify?.acceptance

    return {
        agent: yield* agentSettings('verify', request, source, acceptance?.image ?? config.build?.check?.image),
        acceptance: {
            command: yield* required(
                [request.acceptance.command, configured(acceptance?.command)],
                missing('acceptance test command', '--acceptance', Option.none(), ['verify.acceptance.command']),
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

export const scoreSettings = (request: ScoreRequest, config: RepositoryConfig) =>
    agentSettings('score', request, { config, instructions: {}, skills: {} })
