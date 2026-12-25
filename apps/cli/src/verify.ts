import { DISPUTES } from '@loopfab/build'
import type { StageFailure } from '@loopfab/build'
import { Spec } from '@loopfab/contracts'
import type { RunState } from '@loopfab/contracts'
import type { Sandbox } from '@loopfab/sandbox'
import { makeOpenSpec } from '@loopfab/spec-egm-openspec'
import { makeGitRunState } from '@loopfab/state-gitref'
import { loadVerify } from '@loopfab/verify'
import type {
    AcceptanceItem,
    Conformance,
    ConformanceFinding,
    DisputeRecord,
    ItemVerdict,
    RecordedVerify,
    VerifyInput,
    VerifyOutcome,
} from '@loopfab/verify'
import { Cause, Clock, Effect, Option } from 'effect'

import { agentAccess } from './agent.ts'
import { builtScope } from './built.ts'
import { commitMessage } from './config.ts'
import { Refused } from './errors.ts'
import { runStage } from './lifecycle.ts'
import type { Protect } from './output.ts'
import { authorOf, checkHost, checkSandbox } from './preflight.ts'
import type { VerifyRequest } from './request.ts'
import { verifySettings } from './settings.ts'
import { runReferenceOf } from './stage.ts'

export type Verify = (input: VerifyInput) => Effect.Effect<VerifyOutcome, StageFailure, Sandbox | RunState | Spec>

export interface VerifyResult {
    readonly id: string
    readonly outcome: VerifyOutcome
    readonly plan: readonly AcceptanceItem[]
}

const unreadable = (failure: { readonly operation: string; readonly detail?: string | undefined }) =>
    new Refused({ reason: `cannot read the verify run: ${failure.detail ?? failure.operation}` })

export const verifyWork = Effect.fn('cli.verify')(function* (request: VerifyRequest, verify: Verify) {
    const access = yield* checkHost(request)
    const scope = yield* builtScope(request.cwd, request.id)
    const settings = yield* verifySettings(request, scope)
    const author = yield* authorOf(scope.repository)
    yield* checkSandbox

    const timestamp = Math.floor((yield* Clock.currentTimeMillis) / 1000)
    const state = makeGitRunState(scope.repository, 'verify')
    const spec = yield* Spec.pipe(Effect.provide(makeOpenSpec()))
    const outcome = yield* runStage(
        verify({
            repository: scope.repository,
            id: request.id,
            base: scope.base,
            head: scope.head,
            identity: { ...author, timestamp },
            message: commitMessage(scope.config, 'tests', request.id),
            checkImage: settings.agent.checkImage,
            acceptance: settings.acceptance,
            maxRepairs: settings.maxRepairs,
            dependencies: settings.dependencies,
            conformance: Option.some(spec.conformance(request.id)),
            ...(yield* agentAccess(request, settings.agent, access)),
        }),
        { workItem: request.id, stage: 'verify', step: 'verify' },
        (ended) => ended._tag,
        (cause) => ({ outcome: Cause.hasInterruptsOnly(cause) ? 'interrupted' : 'failed' }),
    ).pipe(Effect.provide(makeOpenSpec()), Effect.provide(state))
    const recorded = yield* loadVerify(request.id).pipe(Effect.mapError(unreadable), Effect.provide(state))

    return {
        id: request.id,
        outcome,
        plan: Option.match(recorded, { onNone: () => [], onSome: (run) => run.progress.plan }),
    } satisfies VerifyResult
}, Effect.scoped)

const identity: Protect = (text) => text

const indented = (text: string) => text.split('\n').map((line) => `    ${line}`)

const lineRange = (start: number, end: number) => (start === end ? `${start}` : `${start}-${end}`)

const locationOf = ({ path, startLine, endLine }: ConformanceFinding) => {
    if (path === undefined) {
        return
    }

    return startLine === undefined || endLine === undefined ? path : `${path}:${lineRange(startLine, endLine)}`
}

const conformanceFindingLines = (findings: readonly ConformanceFinding[], protect: Protect) =>
    findings.flatMap((finding) => {
        const location = locationOf(finding)

        return [
            `- [${finding.severity} ${finding.dimension}] ${protect(finding.requirement)}: ${protect(finding.message)}`,
            ...(location === undefined ? [] : [`  at: ${protect(location)}`]),
            ...(finding.suggestion === undefined ? [] : ['  suggestion:', ...indented(protect(finding.suggestion))]),
        ]
    })

const conformanceLines = (conformance: Conformance | undefined, protect: Protect): string[] => {
    if (conformance === undefined) {
        return []
    }

    if (conformance.status === 'not-checked') {
        return ['spec conformance not checked']
    }

    return [
        ...(conformance.findings.length === 0
            ? []
            : ['conformance:', ...conformanceFindingLines(conformance.findings, protect)]),
        ...(conformance.unanchored === 0
            ? []
            : [`dropped ${conformance.unanchored} conformance finding(s) whose code was not found`]),
    ]
}

const scenarioName = (plan: readonly AcceptanceItem[], id: string) => {
    const item = plan.find((candidate) => candidate.id === id)

    return item === undefined ? id : `${item.capability} / ${item.requirement} / ${item.scenario} (${id})`
}

const itemLines = (plan: readonly AcceptanceItem[], items: readonly ItemVerdict[], protect: Protect) =>
    items.flatMap((item) => [
        `[${item.verdict}] ${protect(scenarioName(plan, item.id))}${item.reason === undefined ? '' : ` [${item.reason}]`}`,
        ...(item.message === undefined ? [] : indented(protect(item.message))),
    ])

const retiredLines = (retired: readonly string[] | undefined, protect: Protect) =>
    retired === undefined || retired.length === 0
        ? []
        : ['retired tests:', ...retired.map((path) => `- ${protect(path)}`)]

const verdictLines = (outcome: VerifyOutcome, plan: readonly AcceptanceItem[], protect: Protect): string[] => {
    switch (outcome._tag) {
        case 'skipped': {
            return ['no spec change or no scenario to verify']
        }

        case 'quota':

        case 'branch-conflict': {
            return []
        }

        case 'plan-failed': {
            return [`detail: ${protect(outcome.detail)}`]
        }

        case 'agent-error': {
            return [
                `reason: ${outcome.reason}${outcome.exitCode === undefined ? '' : `, exit code ${outcome.exitCode}`}`,
            ]
        }

        case 'invalid-candidate': {
            return outcome.path === undefined ? [] : [`path: ${protect(outcome.path)}`]
        }

        case 'plan-disputed': {
            return disputeLines(outcome.disputes, protect)
        }

        default: {
            return [
                ...itemLines(plan, outcome.items, protect),
                ...outcome.orphans.map((token) => `orphan: ${protect(token)}`),
                ...(outcome.regressions ?? []).flatMap((regression) => [
                    `[regression] ${protect(regression.id)}`,
                    ...(regression.message === undefined ? [] : indented(protect(regression.message))),
                ]),
                ...retiredLines(outcome.retired, protect),
                ...disputeLines(outcome.disputes ?? [], protect),
                ...conformanceLines(outcome.conformance, protect),
                ...(outcome.tests === undefined
                    ? []
                    : [`tests: ${protect(outcome.tests.branch)} ${protect(outcome.tests.commit)}`]),
                ...(outcome.detail === undefined ? [] : [`detail: ${protect(outcome.detail)}`]),
            ]
        }
    }
}

const disputeLines = (disputes: readonly DisputeRecord[], protect: Protect) =>
    disputes.flatMap((dispute) => [
        `[dispute] ${protect(dispute.id)} ${dispute.ruling}`,
        ...indented(protect(dispute.reason)),
    ])

export const verifyResultLines = (
    outcome: VerifyOutcome,
    plan: readonly AcceptanceItem[],
    protect: Protect = identity,
): string[] => verdictLines(outcome, plan, protect)

const failedScenarioLines = (plan: readonly AcceptanceItem[], item: ItemVerdict) => {
    const scenario = plan.find((candidate) => candidate.id === item.id)

    return [
        `- ${scenarioName(plan, item.id)}${item.reason === 'regression' ? ' (passed before the change)' : ''}`,
        ...(scenario === undefined ? [] : indented(scenario.text)),
        ...(item.message === undefined ? [] : ['  Observed:', ...indented(item.message)]),
        '',
    ]
}

export const verifyFeedback = (outcome: VerifyOutcome, plan: readonly AcceptanceItem[]) =>
    [
        `The acceptance tests of the build at ${outcome.head} failed these scenarios:`,
        '',
        ...('items' in outcome ? outcome.items : [])
            .filter((item) => item.verdict === 'fail')
            .flatMap((item) => failedScenarioLines(plan, item)),
        ...('regressions' in outcome ? (outcome.regressions ?? []) : []).flatMap((regression) => [
            `- earlier acceptance test ${regression.id} now fails`,
            ...(regression.message === undefined ? [] : ['  Observed:', ...indented(regression.message)]),
            '',
        ]),
        ...conformanceFeedback('conformance' in outcome ? outcome.conformance : undefined),
        ...rulingLines('disputes' in outcome ? (outcome.disputes ?? []) : []),
        `If a failed scenario's test checks something the scenario does not say, you may dispute it: add a line \`- [sc:0123abcd] "<words quoted from the scenario>" <reason>\` to \`${DISPUTES}\`. Dispute only when the scenario text supports you; fix the code otherwise.`,
    ]
        .join('\n')
        .trimEnd()

const conformanceFeedback = (conformance: Conformance | undefined) =>
    conformance === undefined || conformance.findings.length === 0
        ? []
        : [
              'A check of the code against the spec change found:',
              '',
              ...conformanceFindingLines(conformance.findings, identity),
              '',
          ]

const rulingLines = (disputes: readonly DisputeRecord[]) =>
    disputes.length === 0
        ? []
        : [
              'Rulings on the disputes of the previous build:',
              '',
              ...disputes.flatMap((dispute) => [`- ${dispute.id}: ${dispute.ruling}`, ...indented(dispute.reason), '']),
          ]

export const clarifyFeedback = (disputes: readonly DisputeRecord[], plan: readonly AcceptanceItem[]) =>
    [
        'The builder disputed these scenarios and a reviewer found them ambiguous. Make each one say exactly what is expected:',
        '',
        ...disputes.flatMap((dispute) =>
            dispute.ruling === 'spec-ambiguous'
                ? [
                      `- ${scenarioName(plan, dispute.id)}`,
                      ...indented(plan.find((candidate) => candidate.id === dispute.id)?.text ?? ''),
                      ...(dispute.quote === undefined ? [] : [`  Builder quoted: "${dispute.quote}"`]),
                      ...(dispute.claim === undefined ? [] : [`  Builder's reason: ${dispute.claim}`]),
                      `  Reviewer: ${dispute.reason}`,
                      '',
                  ]
                : [],
        ),
    ]
        .join('\n')
        .trimEnd()

export const describeVerify = (outcome: VerifyOutcome) => {
    if (!('items' in outcome)) {
        return outcome._tag
    }

    const notTestable = outcome.items.filter((item) => item.verdict === 'not-testable').length
    const summary = `${outcome._tag}, ${outcome.items.filter((item) => item.verdict === 'pass').length} of ${outcome.items.length} scenario(s) passed`

    const regressions = 'regressions' in outcome ? (outcome.regressions?.length ?? 0) : 0
    const disputed = outcome.disputes?.length ?? 0

    return [
        summary,
        ...(notTestable > 0 ? [`${notTestable} not testable`] : []),
        ...(regressions > 0 ? [`${regressions} regression(s)`] : []),
        ...(disputed > 0 ? [`${disputed} disputed`] : []),
    ].join(', ')
}

export const verifyOutputLines = (result: VerifyResult, protect: Protect = identity): string[] => [
    `verify ${protect(result.id)}: ${result.outcome._tag}`,
    ...verdictLines(result.outcome, result.plan, protect),
]

export const verifyExitCode = (outcome: VerifyOutcome) => {
    switch (outcome._tag) {
        case 'passed':

        case 'skipped': {
            return 0
        }

        case 'quota': {
            return 3
        }

        default: {
            return 4
        }
    }
}

export const verifyOutcomeOf = (run: RecordedVerify) =>
    run.status === 'running' || run.progress.outcome === undefined ? 'in progress' : run.progress.outcome._tag

const disputesOf = (run: RecordedVerify) => {
    const { outcome } = run.progress

    if (outcome !== undefined && 'disputes' in outcome && outcome.disputes !== undefined) {
        return outcome.disputes
    }

    return run.progress.rounds.at(-1)?.disputes ?? []
}

export const verifyEvidenceLines = (run: RecordedVerify): string[] => {
    const { progress } = run
    const last = progress.rounds.at(-1)

    return [
        `outcome: ${verifyOutcomeOf(run)}`,
        ...(last === undefined ? [] : itemLines(progress.plan, last.items, identity)),
        ...(last?.regressions ?? []).flatMap((regression) => [
            `[regression] ${regression.id}`,
            ...(regression.message === undefined ? [] : indented(regression.message)),
        ]),
        ...retiredLines(last?.retired, identity),
        ...disputeLines(disputesOf(run), identity),
        ...conformanceLines(last?.conformance, identity),
    ]
}

export const verifyStatusLines = (id: string, run: RecordedVerify, namespace = 'verify'): string[] => {
    const { progress } = run
    const last = progress.rounds.at(-1)

    return [
        `run: ${id}`,
        'stage: verify',
        `status: ${run.status}`,
        `base: ${progress.base}`,
        `head: ${progress.head}`,
        `plan: ${progress.plan.length} scenario(s), digest ${progress.planDigest}`,
        `rounds: ${progress.rounds.length}`,
        `outcome: ${verifyOutcomeOf(run)}`,
        ...(last === undefined ? [] : itemLines(progress.plan, last.items, identity)),
        ...conformanceLines(last?.conformance, identity),
        ...(progress.published === undefined ? [] : [`tests: loopfab/verify/${id} ${progress.published}`]),
        `history: git log ${runReferenceOf(namespace, id)}`,
    ]
}
