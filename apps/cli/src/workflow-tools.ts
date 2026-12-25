import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { Effect } from 'effect'

import {
    CONFIG_PATH,
    EMPTY_CONFIG,
    MAX_CONFIG_BYTES,
    decodeConfig,
    dependencyChangesOf,
    protectedOf,
    refuse,
    workflowsOf,
} from './config.ts'
import type { RepositoryConfig } from './config.ts'
import { Refused } from './errors.ts'
import { git } from './git.ts'
import { repositoryOf } from './status.ts'
import { DEFAULT_MAX_STEPS, DONE, STOP, isGate, isTool, reachableFrom } from './workflow.ts'
import type { Workflow, WorkflowStep } from './workflow.ts'

type Warn = (line: string) => Effect.Effect<void>

const isMissing = (error: unknown) =>
    error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')

const unreadable = () => new Refused({ reason: `${CONFIG_PATH}: cannot read it from the worktree` })

const readWorktree = Effect.fnUntraced(function* (repository: string) {
    const path = join(repository, CONFIG_PATH)
    const stats = yield* Effect.tryPromise({
        try: () => lstat(path).catch((error: unknown) => (isMissing(error) ? undefined : Promise.reject(error))),
        catch: unreadable,
    })

    if (stats === undefined) {
        return
    }

    if (!stats.isFile()) {
        return yield* refuse('must be a regular file')
    }

    if (stats.size > MAX_CONFIG_BYTES) {
        return yield* refuse(`is larger than ${MAX_CONFIG_BYTES} bytes`)
    }

    return yield* Effect.tryPromise({ try: () => readFile(path, 'utf8'), catch: unreadable })
})

const hasUncommittedConfig = Effect.fnUntraced(function* (repository: string, isPresent: boolean) {
    const head = yield* git(repository, ['rev-parse', '--verify', '--quiet', `HEAD:${CONFIG_PATH}`])
    const worktree = isPresent ? yield* git(repository, ['hash-object', '--', CONFIG_PATH]) : undefined

    return head.stdout.trim() !== (worktree?.stdout.trim() ?? '')
})

const loadWorktreeConfig = Effect.fnUntraced(function* (cwd: string, warn: Warn) {
    const repository = yield* repositoryOf(cwd)
    const text = yield* readWorktree(repository)

    if (yield* hasUncommittedConfig(repository, text !== undefined)) {
        yield* warn(`note: ${CONFIG_PATH} differs from HEAD; new runs use the version at HEAD until it is committed`)
    }

    return { isPresent: text !== undefined, config: text === undefined ? EMPTY_CONFIG : yield* decodeConfig(text) }
})

const targetsOf = (workflow: Workflow) => (step: string) =>
    Object.hasOwn(workflow.steps, step) ? Object.values(workflow.steps[step]?.on ?? {}) : []

const isLoopfabPath = (path: string) => path === '.loopfab' || path.startsWith('.loopfab/')

const warningsOf = (config: RepositoryConfig, name: string, workflow: Workflow) => {
    const reached = reachableFrom([workflow.start], targetsOf(workflow))
    const steps = Object.entries(workflow.steps)
    const guarded = new Set([
        ...protectedOf(config),
        ...(dependencyChangesOf(config) === 'deny' ? (config.dependencies?.key ?? []) : []),
    ])
    const warnings: string[] = []

    if (!reached.has(DONE)) {
        warnings.push(`workflows.${name}: no route reaches ${DONE}`)
    }

    for (const [stepName, step] of steps) {
        const path = `workflows.${name}.steps.${stepName}`

        if (!reached.has(stepName)) {
            warnings.push(`${path}: cannot be reached from ${workflow.start}`)
        }

        if ('stage' in step && step.stage === 'verify' && config.verify?.acceptance?.command === undefined) {
            warnings.push(`${path}: needs verify.acceptance.command, or --acceptance on every run`)
        }

        const blocked = isGate(step)
            ? (step.when?.paths ?? []).filter((entry) => guarded.has(entry) || isLoopfabPath(entry))
            : []

        if (blocked.length > 0) {
            warnings.push(
                `${path}.when.paths: builds may not change ${blocked.map((entry) => JSON.stringify(entry)).join(', ')}, so the gate never waits for it`,
            )
        }
    }

    return warnings
}

export const checkWorkflows = Effect.fn('cli.workflow.check')(function* (cwd: string, warn: Warn) {
    const { config, isPresent } = yield* loadWorktreeConfig(cwd, warn)
    const warnings = Object.entries(config.workflows ?? {}).flatMap(([name, workflow]) =>
        warningsOf(config, name, workflow),
    )

    yield* Effect.forEach(warnings, (warning) => warn(`warning: ${warning}`), { discard: true })

    return [isPresent ? `${CONFIG_PATH}: valid` : `${CONFIG_PATH}: missing, the built-in workflows apply`]
})

const limitOf = (workflow: Workflow) => workflow.maxSteps ?? DEFAULT_MAX_STEPS

export const listWorkflows = Effect.fn('cli.workflow.list')(function* (cwd: string, warn: Warn) {
    const { config } = yield* loadWorktreeConfig(cwd, warn)

    return Object.entries(workflowsOf(config)).map(([name, workflow]) =>
        [
            name,
            Object.hasOwn(config.workflows ?? {}, name) ? 'configured' : 'built-in',
            `start ${workflow.start}`,
            `${Object.keys(workflow.steps).length} steps`,
            `max steps ${limitOf(workflow)}`,
        ].join('\t'),
    )
})

const describeStep = (step: WorkflowStep) => {
    if (isGate(step)) {
        return 'approval gate'
    }

    if (isTool(step)) {
        return `tool ${step.tool}`
    }

    return [
        `stage ${step.stage}`,
        ...(step.feedback === true ? ['feedback'] : []),
        ...(step.maxRuns === undefined ? [] : [`max runs ${step.maxRuns}`]),
    ].join(', ')
}

const stepsInOrder = (workflow: Workflow) => {
    const names = reachableFrom([workflow.start], targetsOf(workflow))
    const isStep = (name: string) => Object.hasOwn(workflow.steps, name)
    const unreached = Object.keys(workflow.steps).filter((name) => !names.has(name))

    return [...names, ...unreached]
        .filter((name) => isStep(name))
        .map((name) => ({ name, step: workflow.steps[name]!, isReached: names.has(name) }))
}

const textLines = (name: string, workflow: Workflow) => [
    `workflow: ${name}`,
    `start: ${workflow.start}`,
    `max steps: ${limitOf(workflow)}`,
    ...stepsInOrder(workflow).flatMap(({ name: stepName, step, isReached }) => [
        '',
        `${stepName}: ${describeStep(step)}${isReached ? '' : ' (not reachable)'}`,
        ...(isGate(step) && step.when !== undefined
            ? [`  waits only for: ${step.when.paths.map((path) => JSON.stringify(path)).join(', ')}`]
            : []),
        ...Object.entries(step.on ?? {}).map(([outcome, target]) => `  ${outcome} -> ${target}`),
    ]),
    '',
    `outcomes without a route -> ${STOP}`,
]

// Step names have no underscore, and the prefix keeps words such as `end`, which Mermaid reserves, out of the IDs.
const nodeOf = (target: string) => (target === DONE || target === STOP ? target : `step_${target.replaceAll('-', '_')}`)

const mermaidLines = (workflow: Workflow) => {
    const steps = stepsInOrder(workflow)
    const targets = new Set(steps.flatMap(({ step }) => Object.values(step.on ?? {})))

    return [
        'flowchart TD',
        ...steps.map(({ name, step }) => {
            const label = `"${name}: ${describeStep(step)}${isGate(step) && step.when !== undefined ? ' for some paths' : ''}"`

            return `    ${nodeOf(name)}${isGate(step) ? `{{${label}}}` : `[${label}]`}`
        }),
        ...[DONE, STOP].filter((end) => targets.has(end)).map((end) => `    ${end}(["${end}"])`),
        ...steps.flatMap(({ name, step }) =>
            Object.entries(step.on ?? {}).map(
                ([outcome, target]) => `    ${nodeOf(name)} -->|"${outcome}"| ${nodeOf(target)}`,
            ),
        ),
    ]
}

export const showWorkflow = Effect.fn('cli.workflow.show')(function* (
    cwd: string,
    warn: Warn,
    name: string,
    isMermaid: boolean,
) {
    const { config } = yield* loadWorktreeConfig(cwd, warn)
    const workflows = workflowsOf(config)
    const workflow = Object.hasOwn(workflows, name) ? workflows[name] : undefined

    if (workflow === undefined) {
        return yield* new Refused({
            reason: `no workflow named ${name} (known: ${Object.keys(workflows).join(', ')})`,
        })
    }

    return isMermaid ? mermaidLines(workflow) : textLines(name, workflow)
})
