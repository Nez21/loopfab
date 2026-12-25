import type { ArchiveOutcome } from '@loopfab/archive'
import type { BuildOutcome } from '@loopfab/build'
import { WorkItemId } from '@loopfab/contracts'
import type { ReviewOutcome } from '@loopfab/review'
import type { SpecOutcome } from '@loopfab/spec'
import type { VerifyOutcome } from '@loopfab/verify'
import { Schema } from 'effect'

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

const GATE_OUTCOMES = ['approved', 'rejected'] as const

const OUTCOMES = {
    spec: Object.keys(SPEC_ROUTES),
    build: Object.keys(BUILD_ROUTES),
    review: Object.keys(REVIEW_ROUTES),
    verify: Object.keys(VERIFY_ROUTES),
    approval: GATE_OUTCOMES,
    archive: Object.keys(ARCHIVE_ROUTES),
} as const satisfies Record<string, readonly string[]>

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
    on: Schema.optionalKey(Routes),
})

const ToolStep = Schema.Struct({
    tool: Schema.Literal('archive'),
    on: Schema.optionalKey(Routes),
})

const Step = Schema.Union([StageStep, GateStep, ToolStep])

export const Workflow = Schema.Struct({
    start: Schema.String,
    maxSteps: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
    steps: Schema.Record(Schema.String, Step),
})

export type Workflow = typeof Workflow.Type
export type WorkflowStep = typeof Step.Type
export type StageStep = typeof StageStep.Type

export const isGate = (step: WorkflowStep): step is typeof GateStep.Type => 'gate' in step

export const isTool = (step: WorkflowStep): step is typeof ToolStep.Type => 'tool' in step

const isStage = (step: WorkflowStep): step is StageStep => 'stage' in step

export const kindOf = (step: WorkflowStep) => {
    if (isGate(step)) {
        return step.gate
    }

    return isTool(step) ? step.tool : step.stage
}

const describeKind = (step: WorkflowStep) => {
    if (isGate(step)) {
        return 'an approval gate'
    }

    return isTool(step) ? `the ${step.tool} step` : `the ${step.stage} stage`
}

export const Workflows = Schema.Record(Schema.String, Workflow)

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

        return problems
    })

export const routeOf = (workflow: Workflow, step: string, outcome: string): string =>
    workflow.steps[step]?.on?.[outcome] ?? STOP
