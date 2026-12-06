import type { BuildOutcome } from '@loopfab/build'
import { WorkItemId } from '@loopfab/contracts'
import type { SpecOutcome } from '@loopfab/spec'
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

const OUTCOMES = { spec: Object.keys(SPEC_ROUTES), build: Object.keys(BUILD_ROUTES) } as const

export const DONE = 'done'
export const STOP = 'stop'
export const DEFAULT_MAX_STEPS = 6

const Step = Schema.Struct({
    stage: Schema.Literals(['spec', 'build']),
    feedback: Schema.optionalKey(Schema.Literal(true)),
    on: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
})

export const Workflow = Schema.Struct({
    start: Schema.String,
    maxSteps: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
    steps: Schema.Record(Schema.String, Step),
})

export type Workflow = typeof Workflow.Type
export type WorkflowStep = typeof Step.Type

export const Workflows = Schema.Record(Schema.String, Workflow)

export const BUILT_IN_WORKFLOWS: Readonly<Record<string, Workflow>> = {
    feature: {
        start: 'spec',
        steps: {
            spec: { stage: 'spec', on: { published: 'build' } },
            build: { stage: 'build', on: { published: DONE, 'check-failed': 'revise' } },
            revise: { stage: 'spec', feedback: true, on: { published: 'build' } },
        },
    },
    fix: {
        start: 'build',
        steps: { build: { stage: 'build', on: { published: DONE } } },
    },
}

const isName = Schema.is(WorkItemId)

const stepProblems = (path: string, names: ReadonlySet<string>, step: WorkflowStep): string[] => {
    const problems: string[] = []

    if (step.feedback === true && step.stage !== 'spec') {
        problems.push(`${path}.feedback: only spec steps take feedback`)
    }

    const routes = Object.entries(step.on ?? {})

    for (const [outcome, target] of routes) {
        const route = `${path}.on.${outcome}`

        if (outcome === 'quota' || outcome === 'questions') {
            problems.push(`${route}: ${outcome} pauses the workflow and cannot be routed`)
        } else if (!OUTCOMES[step.stage].includes(outcome)) {
            problems.push(`${route}: not an outcome of the ${step.stage} stage`)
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

        if (!names.has(workflow.start)) {
            problems.push(`${path}.start: no step named ${workflow.start}`)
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
