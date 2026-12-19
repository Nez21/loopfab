import { describe, expect, it } from '@effect/vitest'
import type { SpecScenario } from '@loopfab/contracts'
import { Effect } from 'effect'

import { AcceptancePlanError, planAcceptance, scenarioToken } from '../index.ts'

const scenario = (requirement: string, name: string, capability = 'cli/greet'): SpecScenario => ({
    capability,
    requirement,
    scenario: name,
    operation: 'added',
    text: `- **WHEN** ${name}\n- **THEN** it holds`,
})

describe('scenario tokens', () => {
    it('hashes the capability, requirement and scenario name', () => {
        expect(scenarioToken(scenario('Say farewell', 'Farewell'))).toBe('sc:62c00721')
    })

    it('ignores leading, trailing and repeated whitespace', () => {
        expect(scenarioToken(scenario('  Say   farewell ', 'Farewell\n'))).toBe(
            scenarioToken(scenario('Say farewell', 'Farewell')),
        )
    })

    it('tells the same requirement in two capabilities apart', () => {
        expect(scenarioToken(scenario('Say farewell', 'Farewell', 'cli/wave'))).not.toBe(
            scenarioToken(scenario('Say farewell', 'Farewell')),
        )
    })

    it('tells the same title in two requirements apart', () => {
        expect(scenarioToken(scenario('Filter findings', 'No findings'))).not.toBe(
            scenarioToken(scenario('Judge led reviews', 'No findings')),
        )
    })
})

describe('acceptance plan', () => {
    it.effect('plans one item per scenario in order with a digest', () =>
        Effect.gen(function* () {
            const listed = [scenario('Say farewell', 'Farewell'), scenario('Say farewell', 'No name')]
            const plan = yield* planAcceptance(listed)

            expect(plan.items).toEqual(listed.map((entry) => ({ id: scenarioToken(entry), ...entry })))
            expect(plan.digest).toMatch(/^sha256:[0-9a-f]{64}$/)
        }),
    )

    it.effect('keeps the digest when the scenarios are reordered', () =>
        Effect.gen(function* () {
            const listed = [scenario('Say farewell', 'Farewell'), scenario('Say hello', 'Hello')]
            const forward = yield* planAcceptance(listed)
            const backward = yield* planAcceptance(listed.toReversed())

            expect(backward.digest).toBe(forward.digest)
            expect(yield* planAcceptance([listed[0] as SpecScenario])).not.toHaveProperty('digest', forward.digest)
        }),
    )

    it.effect('retires the tokens of removed scenarios and of modified plan items', () =>
        Effect.gen(function* () {
            const added = scenario('Say hello', 'Hello')
            const modified: SpecScenario = { ...scenario('Say farewell', 'Farewell'), operation: 'modified' }
            const removed: SpecScenario = { ...scenario('Shout', 'Loud'), operation: 'removed' }
            const readded: SpecScenario = { ...added, operation: 'removed' }
            const plan = yield* planAcceptance([added, modified, removed, readded])

            expect(plan.items.map((item) => item.id)).toEqual([scenarioToken(added), scenarioToken(modified)])
            expect(plan.retired).toEqual([scenarioToken(removed), scenarioToken(modified)])
        }),
    )

    it.effect('plans nothing for no scenarios', () =>
        Effect.gen(function* () {
            expect((yield* planAcceptance([])).items).toEqual([])
        }),
    )

    it.effect('refuses scenarios that share a token', () =>
        Effect.gen(function* () {
            const twice = scenario('Say farewell', 'Farewell')
            const error = yield* Effect.flip(planAcceptance([twice, scenario('Say hello', 'Hello'), twice]))

            expect(error).toBeInstanceOf(AcceptancePlanError)
            expect(error.clashes).toEqual([
                {
                    id: scenarioToken(twice),
                    scenarios: [
                        { capability: 'cli/greet', requirement: 'Say farewell', scenario: 'Farewell' },
                        { capability: 'cli/greet', requirement: 'Say farewell', scenario: 'Farewell' },
                    ],
                },
            ])
        }),
    )
})
