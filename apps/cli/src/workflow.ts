import type { ArchiveOutcome } from '@loopfab/archive'
import type { BuildOutcome } from '@loopfab/build'
import { WorkItemId } from '@loopfab/contracts'
import type { ReviewOutcome } from '@loopfab/review'
import type { ScriptOutcome } from '@loopfab/script'
import type { SpecOutcome } from '@loopfab/spec'
import type { VerifyOutcome } from '@loopfab/verify'
import { Schema } from 'effect'

import { HostPort, Seconds, VmSize } from './config-fields.ts'
import { resolvePaths } from './paths.ts'
import type { PathGroups } from './paths.ts'

type Routable<Outcome extends { readonly _tag: string }> = Exclude<Outcome['_tag'], 'quota' | 'questions'>

const SPEC_ROUTES: Record<Routable<SpecOutcome>, true> = {
    published: true,
    'no-changes': true,
    'invalid-candidate': true,
    'agent-error': true,
    'check-failed': true,
    'review-failed': true,
    'branch-conflict': true,
    'planning-failed': true,
}

const BUILD_ROUTES: Record<Routable<BuildOutcome>, true> = {
    published: true,
    'no-changes': true,
    'invalid-candidate': true,
    'agent-error': true,
    'gate-changed': true,
    'check-failed': true,
    'branch-conflict': true,
}

const ARCHIVE_ROUTES: Record<ArchiveOutcome['_tag'], true> = {
    archived: true,
    skipped: true,
    'archive-failed': true,
    'invalid-candidate': true,
    'branch-conflict': true,
}

const REVIEW_ROUTES: Record<Routable<ReviewOutcome>, true> = {
    clean: true,
    findings: true,
    incomplete: true,
}

const VERIFY_ROUTES: Record<Routable<VerifyOutcome>, true> = {
    passed: true,
    failed: true,
    inconclusive: true,
    blocked: true,
    'plan-disputed': true,
    skipped: true,
    'plan-failed': true,
    'agent-error': true,
    'invalid-candidate': true,
    'branch-conflict': true,
}

const SCRIPT_ROUTES: Record<ScriptOutcome['_tag'], true> = {
    passed: true,
    failed: true,
}

const GATE_OUTCOMES = ['approved', 'rejected'] as const

const OUTCOMES = {
    spec: Object.keys(SPEC_ROUTES),
    build: Object.keys(BUILD_ROUTES),
    review: Object.keys(REVIEW_ROUTES),
    verify: Object.keys(VERIFY_ROUTES),
    approval: GATE_OUTCOMES,
    archive: Object.keys(ARCHIVE_ROUTES),
    script: Object.keys(SCRIPT_ROUTES),
} as const satisfies Record<string, readonly string[]>

export type StepKind = keyof typeof OUTCOMES

export const KIND_TRAITS: Record<StepKind, { readonly success: string; readonly canAsk: boolean }> = {
    spec: { success: 'published' satisfies Routable<SpecOutcome>, canAsk: true },
    build: { success: 'published' satisfies Routable<BuildOutcome>, canAsk: false },
    review: { success: 'clean' satisfies Routable<ReviewOutcome>, canAsk: false },
    verify: { success: 'passed' satisfies Routable<VerifyOutcome>, canAsk: false },
    approval: { success: 'approved' satisfies (typeof GATE_OUTCOMES)[number], canAsk: false },
    archive: { success: 'archived' satisfies ArchiveOutcome['_tag'], canAsk: false },
    script: { success: 'passed' satisfies ScriptOutcome['_tag'], canAsk: false },
}

export const DONE = 'done'
export const STOP = 'stop'
export const DEFAULT_MAX_STEPS = 10

const Routes = Schema.Record(Schema.String, Schema.String)

const StageStep = Schema.Struct({
    stage: Schema.Literals(['spec', 'build', 'review', 'verify']),
    feedback: Schema.optionalKey(Schema.Literal(true)),
    maxRuns: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
    on: Schema.optionalKey(Routes),
})

const GateStep = Schema.Struct({
    gate: Schema.Literal('approval'),
    when: Schema.optionalKey(Schema.Struct({ paths: Schema.Array(Schema.String.check(Schema.isMinLength(1))) })),
    on: Schema.optionalKey(Routes),
})

const ToolStep = Schema.Struct({
    tool: Schema.Literal('archive'),
    on: Schema.optionalKey(Routes),
})

const ScriptStep = Schema.Struct({
    script: Schema.String.check(Schema.isPattern(/\S/)),
    image: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
    timeoutSeconds: Schema.optionalKey(Seconds),
    allow: Schema.optionalKey(Schema.Array(HostPort)),
    ...VmSize,
    maxRuns: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
    on: Schema.optionalKey(Routes),
})

const Step = Schema.Union([StageStep, GateStep, ToolStep, ScriptStep])

export const Workflow = Schema.Struct({
    start: Schema.String,
    maxSteps: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
    steps: Schema.Record(Schema.String, Step),
})

export type Workflow = typeof Workflow.Type
export type WorkflowStep = typeof Step.Type
export type StageStep = typeof StageStep.Type
export type ScriptStep = typeof ScriptStep.Type

export const isGate = (step: WorkflowStep): step is typeof GateStep.Type => 'gate' in step

export const isTool = (step: WorkflowStep): step is typeof ToolStep.Type => 'tool' in step

export const isScript = (step: WorkflowStep): step is ScriptStep => 'script' in step

const isStage = (step: WorkflowStep): step is StageStep => 'stage' in step

export const kindOf = (step: WorkflowStep): StepKind => {
    if (isGate(step)) {
        return step.gate
    }

    if (isScript(step)) {
        return 'script'
    }

    return isTool(step) ? step.tool : step.stage
}

const describeKind = (step: WorkflowStep) => {
    if (isGate(step)) {
        return 'an approval gate'
    }

    if (isScript(step)) {
        return 'a script step'
    }

    return isTool(step) ? `the ${step.tool} step` : `the ${step.stage} stage`
}

export const Workflows = Schema.Record(Schema.String, Workflow)

const StepPatch = Schema.Struct({
    feedback: Schema.optionalKey(Schema.Literal(true)),
    maxRuns: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
    on: Schema.optionalKey(Routes),
})

const ExtendingWorkflow = Schema.Struct({
    extends: Schema.String,
    start: Schema.optionalKey(Schema.String),
    maxSteps: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
    steps: Schema.optionalKey(Schema.Record(Schema.String, Schema.Union([Step, StepPatch, Schema.Null]))),
})

export const ConfiguredWorkflows = Schema.Record(Schema.String, Schema.Union([Workflow, ExtendingWorkflow]))

export type ConfiguredWorkflows = typeof ConfiguredWorkflows.Type

export const BUILT_IN_WORKFLOWS: Readonly<Record<string, Workflow>> = {
    feature: {
        start: 'spec',
        maxSteps: 12,
        steps: {
            spec: { stage: 'spec', on: { published: 'build' } },
            build: { stage: 'build', on: { published: 'review', 'check-failed': 'revise' } },
            review: { stage: 'review', on: { clean: 'verify', incomplete: 'verify', findings: 'fix' } },
            fix: { stage: 'build', feedback: true, on: { published: 'review' } },
            verify: {
                stage: 'verify',
                on: {
                    passed: 'archive',
                    skipped: 'archive',
                    inconclusive: 'archive',
                    failed: 'repair',
                    'plan-disputed': 'clarify',
                },
            },
            repair: { stage: 'build', feedback: true, maxRuns: 2, on: { published: 'review' } },
            revise: { stage: 'spec', feedback: true, on: { published: 'build' } },
            clarify: { stage: 'spec', feedback: true, maxRuns: 1, on: { published: 'build' } },
            archive: { tool: 'archive', on: { archived: DONE } },
        },
    },
    fix: {
        start: 'build',
        steps: {
            build: { stage: 'build', on: { published: 'review' } },
            review: { stage: 'review', on: { clean: 'archive', incomplete: 'archive', findings: 'repair' } },
            repair: { stage: 'build', feedback: true, on: { published: 'review' } },
            archive: { tool: 'archive', on: { archived: DONE, skipped: DONE } },
        },
    },
}

const isName = Schema.is(WorkItemId)

const isFullStep = (step: WorkflowStep | typeof StepPatch.Type): step is WorkflowStep =>
    'stage' in step || 'gate' in step || 'tool' in step || 'script' in step

const patchStep = (
    path: string,
    inherited: WorkflowStep,
    patch: typeof StepPatch.Type,
): { readonly step?: WorkflowStep; readonly problems: string[] } => {
    const on = { ...inherited.on, ...patch.on }

    if (!isStage(inherited)) {
        const problems = (['feedback', 'maxRuns'] as const)
            .filter((key) => patch[key] !== undefined)
            .map((key) => `${path}.${key}: ${describeKind(inherited)} takes only on in a patch`)

        return problems.length > 0 ? { problems } : { step: { ...inherited, on }, problems }
    }

    return {
        step: {
            ...inherited,
            ...(patch.feedback !== undefined && { feedback: patch.feedback }),
            ...(patch.maxRuns !== undefined && { maxRuns: patch.maxRuns }),
            on,
        },
        problems: [],
    }
}

// `extends` looks only in BUILT_IN_WORKFLOWS, so `feature: { extends: feature }` cannot refer to itself.
export const resolveWorkflows = (
    configured: ConfiguredWorkflows,
): { readonly workflows: Record<string, Workflow>; readonly problems: string[] } => {
    const workflows: Record<string, Workflow> = {}
    const problems: string[] = []

    for (const [name, workflow] of Object.entries(configured)) {
        if (!('extends' in workflow)) {
            workflows[name] = workflow
            continue
        }

        const path = `workflows.${name}`

        const base = Object.hasOwn(BUILT_IN_WORKFLOWS, workflow.extends)
            ? BUILT_IN_WORKFLOWS[workflow.extends]
            : undefined

        if (base === undefined) {
            problems.push(
                `${path}.extends: no built-in workflow named ${workflow.extends} (built-in: ${Object.keys(BUILT_IN_WORKFLOWS).join(', ')})`,
            )
            continue
        }

        const steps: Record<string, WorkflowStep> = { ...base.steps }
        const own: string[] = []
        const entries = Object.entries(workflow.steps ?? {})

        for (const [stepName, entry] of entries) {
            const stepPath = `${path}.steps.${stepName}`
            const inherited = Object.hasOwn(base.steps, stepName) ? base.steps[stepName] : undefined

            if (entry !== null && isFullStep(entry)) {
                steps[stepName] = entry
            } else if (inherited === undefined) {
                own.push(`${stepPath}: ${workflow.extends} has no such step to ${entry === null ? 'remove' : 'patch'}`)
            } else if (entry === null) {
                delete steps[stepName]
            } else {
                const patched = patchStep(stepPath, inherited, entry)

                own.push(...patched.problems)

                if (patched.step !== undefined) {
                    steps[stepName] = patched.step
                }
            }
        }

        if (own.length > 0) {
            problems.push(...own)
            continue
        }

        const maxSteps = workflow.maxSteps ?? base.maxSteps

        workflows[name] = {
            start: workflow.start ?? base.start,
            ...(maxSteps !== undefined && { maxSteps }),
            steps,
        }
    }

    return { workflows, problems }
}

export const resolveGatePaths = (
    workflows: Readonly<Record<string, Workflow>>,
    groups: PathGroups | undefined,
): { readonly workflows: Record<string, Workflow>; readonly problems: string[] } => {
    const problems: string[] = []

    const resolveStep = (path: string, step: WorkflowStep): WorkflowStep => {
        if (!isGate(step) || step.when === undefined) {
            return step
        }

        const setting = `${path}.when.paths`

        if (step.when.paths.length === 0) {
            problems.push(`${setting}: needs at least one path`)
        }

        const resolved = resolvePaths(setting, step.when.paths, groups)
        problems.push(...resolved.problems)

        return { ...step, when: { paths: resolved.paths } }
    }

    const entries = Object.entries(workflows).map(([name, workflow]) => {
        const steps = Object.entries(workflow.steps).map(([stepName, step]) => [
            stepName,
            resolveStep(`workflows.${name}.steps.${stepName}`, step),
        ])

        return [name, { ...workflow, steps: Object.fromEntries(steps) }]
    })

    return { workflows: Object.fromEntries(entries), problems }
}

// In the order of discovery: a step comes after the first step that leads to it.
export const reachableFrom = (
    starts: readonly string[],
    next: (step: string) => readonly string[],
): ReadonlySet<string> => {
    const seen = new Set(starts)
    let size = 0

    while (size < seen.size) {
        size = seen.size
        const targets = [...seen].flatMap((step) => next(step))

        for (const target of targets) {
            seen.add(target)
        }
    }

    return seen
}

// Where a step can go without running a stage or asking a person, so without any limit.
const freeTargets = (step: WorkflowStep | undefined): readonly string[] => {
    if (step === undefined) {
        return []
    }

    if (isTool(step)) {
        return Object.values(step.on ?? {})
    }

    const approved = isGate(step) && step.when !== undefined ? step.on?.['approved'] : undefined

    return approved === undefined ? [] : [approved]
}

const freeLoop = (workflow: Workflow): readonly string[] => {
    const next = (step: string) => freeTargets(Object.hasOwn(workflow.steps, step) ? workflow.steps[step] : undefined)

    return Object.keys(workflow.steps).filter((step) => reachableFrom(next(step), next).has(step))
}

const stepProblems = (path: string, names: ReadonlySet<string>, step: WorkflowStep): string[] => {
    const problems: string[] = []

    const kind = kindOf(step)

    if (isStage(step) && step.feedback === true && (step.stage === 'review' || step.stage === 'verify')) {
        problems.push(`${path}.feedback: ${step.stage} steps take no feedback`)
    }

    const routes = Object.entries(step.on ?? {})

    for (const [outcome, target] of routes) {
        const route = `${path}.on.${outcome}`

        if (outcome === 'quota' || outcome === 'questions') {
            problems.push(`${route}: ${outcome} pauses the workflow and cannot be routed`)
        } else if (!(OUTCOMES[kind] as readonly string[]).includes(outcome)) {
            problems.push(`${route}: not an outcome of ${describeKind(step)}`)
        }

        if (target !== DONE && target !== STOP && !names.has(target)) {
            problems.push(`${route}: no step named ${target}`)
        }
    }

    return problems
}

export const workflowProblems = (workflows: Readonly<Record<string, Workflow>>): string[] =>
    Object.entries(workflows).flatMap(([name, workflow]) => {
        const path = `workflows.${name}`
        const names = new Set(Object.keys(workflow.steps))
        const problems: string[] = []

        if (!isName(name)) {
            problems.push(`${path}: workflow names use lowercase letters, digits and single hyphens`)
        }

        if (names.size === 0) {
            problems.push(`${path}.steps: needs at least one step`)
        }

        const start = workflow.steps[workflow.start]

        if (start === undefined) {
            problems.push(`${path}.start: no step named ${workflow.start}`)
        } else if (isGate(start)) {
            problems.push(`${path}.start: an approval gate needs an earlier step to approve`)
        } else if (isTool(start)) {
            problems.push(`${path}.start: an archive step needs an earlier build`)
        } else if (isScript(start)) {
            problems.push(`${path}.start: a script needs an earlier build`)
        } else if (start.stage === 'review' || start.stage === 'verify') {
            problems.push(`${path}.start: a ${start.stage} needs an earlier build`)
        }

        for (const [stepName, step] of Object.entries(workflow.steps)) {
            const stepPath = `${path}.steps.${stepName}`

            if (stepName === DONE || stepName === STOP || !isName(stepName)) {
                problems.push(
                    `${stepPath}: step names use lowercase letters, digits and single hyphens and are not ${DONE} or ${STOP}`,
                )
            }

            problems.push(...stepProblems(stepPath, names, step))
        }

        const loop = freeLoop(workflow)

        if (loop.length > 0) {
            problems.push(`${path}.steps: ${loop.join(', ')} can loop without running a stage`)
        }

        return problems
    })

export const routeOf = (workflow: Workflow, step: string, outcome: string): string =>
    workflow.steps[step]?.on?.[outcome] ?? STOP
