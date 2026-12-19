import { createHash } from 'node:crypto'

import type { SpecScenario } from '@loopfab/contracts'
import { Effect, Schema } from 'effect'

export interface AcceptanceItem extends SpecScenario {
    readonly id: string
}

export interface AcceptancePlan {
    readonly items: readonly AcceptanceItem[]
    readonly retired: readonly string[]
    readonly digest: string
}

const ClashingScenario = Schema.Struct({
    capability: Schema.String,
    requirement: Schema.String,
    scenario: Schema.String,
})

export class AcceptancePlanError extends Schema.TaggedError<AcceptancePlanError>()('acceptance-plan-error', {
    clashes: Schema.Array(Schema.Struct({ id: Schema.String, scenarios: Schema.Array(ClashingScenario) })),
}) {}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

const normalize = (text: string) => text.trim().replaceAll(/\s+/g, ' ')

export const scenarioToken = (scenario: Pick<SpecScenario, 'capability' | 'requirement' | 'scenario'>): string =>
    `sc:${sha256([scenario.capability, scenario.requirement, scenario.scenario].map((part) => normalize(part)).join('\n')).slice(0, 8)}`

const digestOf = (items: readonly AcceptanceItem[]) =>
    `sha256:${sha256(JSON.stringify(items.toSorted((left, right) => left.id.localeCompare(right.id))))}`

export const planAcceptance = (
    scenarios: readonly SpecScenario[],
): Effect.Effect<AcceptancePlan, AcceptancePlanError> =>
    Effect.suspend(() => {
        const items = scenarios
            .filter((scenario) => scenario.operation !== 'removed')
            .map((scenario) => ({ id: scenarioToken(scenario), ...scenario }))
        const planned = new Set(items.map((item) => item.id))
        const removed = scenarios
            .filter((scenario) => scenario.operation === 'removed')
            .map((scenario) => scenarioToken(scenario))
            .filter((token) => !planned.has(token))
        const modified = items.filter((item) => item.operation === 'modified').map((item) => item.id)
        const retired = [...new Set([...removed, ...modified])]
        const clashes = Map.groupBy(items, (item) => item.id)
            .entries()
            .filter(([, shared]) => shared.length > 1)
            .map(([id, shared]) => ({
                id,
                scenarios: shared.map(({ capability, requirement, scenario }) => ({
                    capability,
                    requirement,
                    scenario,
                })),
            }))
            .toArray()

        return clashes.length > 0
            ? Effect.fail(new AcceptancePlanError({ clashes }))
            : Effect.succeed({ items, retired, digest: digestOf(items) })
    })
