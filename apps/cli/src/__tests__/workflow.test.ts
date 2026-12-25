import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { decodeConfig, workflowsOf } from '../config.ts'
import { BUILT_IN_WORKFLOWS, routeOf } from '../workflow.ts'

const config = (workflows: string) => `version: 1\nworkflows:\n${workflows}`

const reasonOf = (text: string) =>
    decodeConfig(text).pipe(
        Effect.flip,
        Effect.map((refused) => refused.reason),
    )

describe('workflow config', () => {
    it.effect('decodes a workflow and replaces the built-in of the same name', () =>
        Effect.gen(function* () {
            const decoded = yield* decodeConfig(
                config(`  fix:
    start: build
    maxSteps: 2
    steps:
      build:
        stage: build
        on:
          published: done
          check-failed: stop
`),
            )
            const workflows = workflowsOf(decoded)

            expect(workflows['fix']).toEqual({
                start: 'build',
                maxSteps: 2,
                steps: { build: { stage: 'build', on: { published: 'done', 'check-failed': 'stop' } } },
            })
            expect(workflows['feature']).toEqual(BUILT_IN_WORKFLOWS['feature'])
        }),
    )

    it.effect.each([
        [
            'a start without a step',
            '  w:\n    start: nope\n    steps:\n      a: { stage: build }\n',
            'workflows.w.start: no step named nope',
        ],
        [
            'a route to a missing step',
            '  w:\n    start: a\n    steps:\n      a: { stage: build, on: { published: deploy } }\n',
            'workflows.w.steps.a.on.published: no step named deploy',
        ],
        [
            'an outcome the stage cannot produce',
            '  w:\n    start: a\n    steps:\n      a: { stage: spec, on: { gate-changed: done } }\n',
            'workflows.w.steps.a.on.gate-changed: not an outcome of the spec stage',
        ],
        [
            'a routed quota',
            '  w:\n    start: a\n    steps:\n      a: { stage: build, on: { quota: done } }\n',
            'workflows.w.steps.a.on.quota: quota pauses the workflow and cannot be routed',
        ],
        [
            'routed questions',
            '  w:\n    start: a\n    steps:\n      a: { stage: spec, on: { questions: done } }\n',
            'workflows.w.steps.a.on.questions: questions pauses the workflow and cannot be routed',
        ],
        [
            'feedback on a review step',
            '  w:\n    start: a\n    steps:\n      a: { stage: build }\n      r: { stage: review, feedback: true }\n',
            'workflows.w.steps.r.feedback: review steps take no feedback',
        ],
        [
            'feedback on a verify step',
            '  w:\n    start: a\n    steps:\n      a: { stage: build }\n      v: { stage: verify, feedback: true }\n',
            'workflows.w.steps.v.feedback: verify steps take no feedback',
        ],
        [
            'a verify as the start step',
            '  w:\n    start: v\n    steps:\n      v: { stage: verify }\n',
            'workflows.w.start: a verify needs an earlier build',
        ],
        [
            'a verify route that is not a verify outcome',
            '  w:\n    start: a\n    steps:\n      a: { stage: build }\n      v: { stage: verify, on: { clean: done } }\n',
            'workflows.w.steps.v.on.clean: not an outcome of the verify stage',
        ],
        [
            'a review as the start step',
            '  w:\n    start: r\n    steps:\n      r: { stage: review }\n',
            'workflows.w.start: a review needs an earlier build',
        ],
        [
            'a review route that is not a review outcome',
            '  w:\n    start: a\n    steps:\n      a: { stage: build }\n      r: { stage: review, on: { published: done } }\n',
            'workflows.w.steps.r.on.published: not an outcome of the review stage',
        ],
        [
            'a step named done',
            '  w:\n    start: done\n    steps:\n      done: { stage: build }\n',
            'workflows.w.steps.done:',
        ],
        ['an invalid workflow name', '  W_1:\n    start: a\n    steps:\n      a: { stage: build }\n', 'workflows.W_1:'],
        ['no steps', '  w:\n    start: a\n    steps: {}\n', 'workflows.w.steps: needs at least one step'],
        [
            'an unknown stage',
            '  w:\n    start: a\n    steps:\n      a: { stage: deploy }\n',
            'workflows.w.steps.a.stage',
        ],
        [
            'a gate route other than approved or rejected',
            '  w:\n    start: a\n    steps:\n      a: { stage: spec, on: { published: g } }\n      g: { gate: approval, on: { published: done } }\n',
            'workflows.w.steps.g.on.published: not an outcome of an approval gate',
        ],
        [
            'feedback on a gate',
            '  w:\n    start: a\n    steps:\n      a: { stage: spec, on: { published: g } }\n      g: { gate: approval, feedback: true }\n',
            'workflows.w.steps.g',
        ],
        [
            'a gate as the start step',
            '  w:\n    start: g\n    steps:\n      g: { gate: approval, on: { approved: done } }\n',
            'workflows.w.start: an approval gate needs an earlier step to approve',
        ],
        [
            'an unknown gate',
            '  w:\n    start: a\n    steps:\n      a: { stage: spec, on: { published: g } }\n      g: { gate: merge }\n',
            'workflows.w.steps.g',
        ],
        [
            'an archive step as the start step',
            '  w:\n    start: z\n    steps:\n      z: { tool: archive, on: { archived: done } }\n',
            'workflows.w.start: an archive step needs an earlier build',
        ],
        [
            'an archive route that is not an archive outcome',
            '  w:\n    start: a\n    steps:\n      a: { stage: build, on: { published: z } }\n      z: { tool: archive, on: { published: done } }\n',
            'workflows.w.steps.z.on.published: not an outcome of the archive step',
        ],
        [
            'feedback on an archive step',
            '  w:\n    start: a\n    steps:\n      a: { stage: build, on: { published: z } }\n      z: { tool: archive, feedback: true }\n',
            'workflows.w.steps.z',
        ],
        [
            'an unknown tool',
            '  w:\n    start: a\n    steps:\n      a: { stage: build, on: { published: z } }\n      z: { tool: merge }\n',
            'workflows.w.steps.z',
        ],
        [
            'a zero step budget',
            '  w:\n    start: a\n    maxSteps: 0\n    steps:\n      a: { stage: build }\n',
            'workflows.w.maxSteps',
        ],
    ])('refuses %s', ([, text, reason]) =>
        Effect.gen(function* () {
            expect(yield* reasonOf(config(text))).toContain(reason)
        }),
    )

    it.effect('decodes an approval gate between steps', () =>
        Effect.gen(function* () {
            const decoded = yield* decodeConfig(
                config(
                    '  reviewed:\n    start: a\n    steps:\n      a: { stage: spec, on: { published: g } }\n' +
                        '      g: { gate: approval, on: { approved: b, rejected: stop } }\n      b: { stage: build }\n',
                ),
            )

            expect(workflowsOf(decoded)['reviewed']!.steps['g']).toEqual({
                gate: 'approval',
                on: { approved: 'b', rejected: 'stop' },
            })
        }),
    )

    it.effect('decodes an archive step after a build', () =>
        Effect.gen(function* () {
            const decoded = yield* decodeConfig(
                config(
                    '  shipped:\n    start: a\n    steps:\n      a: { stage: build, on: { published: z } }\n' +
                        '      z: { tool: archive, on: { archived: done, skipped: done, archive-failed: stop } }\n',
                ),
            )

            expect(workflowsOf(decoded)['shipped']!.steps['z']).toEqual({
                tool: 'archive',
                on: { archived: 'done', skipped: 'done', 'archive-failed': 'stop' },
            })
        }),
    )

    it('reviews and archives in the built-in workflows', () => {
        expect(BUILT_IN_WORKFLOWS['feature']!.maxSteps).toBe(12)
        expect(BUILT_IN_WORKFLOWS['fix']!.maxSteps).toBeUndefined()
        expect(BUILT_IN_WORKFLOWS['feature']!.steps['build']!.on).toMatchObject({ published: 'review' })
        expect(BUILT_IN_WORKFLOWS['feature']!.steps['verify']).toEqual({
            stage: 'verify',
            on: {
                passed: 'archive',
                skipped: 'archive',
                inconclusive: 'archive',
                failed: 'repair',
                'plan-disputed': 'clarify',
            },
        })
        expect(BUILT_IN_WORKFLOWS['feature']!.steps['clarify']).toEqual({
            stage: 'spec',
            feedback: true,
            maxRuns: 1,
            on: { published: 'build' },
        })
        expect(BUILT_IN_WORKFLOWS['feature']!.steps['repair']).toEqual({
            stage: 'build',
            feedback: true,
            maxRuns: 2,
            on: { published: 'review' },
        })
        expect(BUILT_IN_WORKFLOWS['feature']!.steps['review']).toEqual({
            stage: 'review',
            on: { clean: 'verify', incomplete: 'verify', findings: 'fix' },
        })
        expect(BUILT_IN_WORKFLOWS['feature']!.steps['fix']).toEqual({
            stage: 'build',
            feedback: true,
            on: { published: 'review' },
        })
        expect(BUILT_IN_WORKFLOWS['fix']!.steps['build']!.on).toEqual({ published: 'review' })
        expect(BUILT_IN_WORKFLOWS['fix']!.steps['repair']).toEqual({
            stage: 'build',
            feedback: true,
            on: { published: 'review' },
        })
        expect(BUILT_IN_WORKFLOWS['feature']!.steps['archive']).toEqual({ tool: 'archive', on: { archived: 'done' } })
        expect(BUILT_IN_WORKFLOWS['fix']!.steps['archive']).toEqual({
            tool: 'archive',
            on: { archived: 'done', skipped: 'done' },
        })
    })

    it('routes unlisted outcomes to stop', () => {
        const feature = BUILT_IN_WORKFLOWS['feature']!

        expect(routeOf(feature, 'spec', 'published')).toBe('build')
        expect(routeOf(feature, 'build', 'check-failed')).toBe('revise')
        expect(routeOf(feature, 'build', 'gate-changed')).toBe('stop')
    })

    it('ships built-in workflows that pass validation', () =>
        Effect.runPromise(decodeConfig(`version: 1\nworkflows: ${JSON.stringify(BUILT_IN_WORKFLOWS)}\n`)))
})
