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
            'feedback on a build step',
            '  w:\n    start: a\n    steps:\n      a: { stage: build, feedback: true }\n',
            'workflows.w.steps.a.feedback: only spec steps take feedback',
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
            'a zero step budget',
            '  w:\n    start: a\n    maxSteps: 0\n    steps:\n      a: { stage: build }\n',
            'workflows.w.maxSteps',
        ],
    ])('refuses %s', ([, text, reason]) =>
        Effect.gen(function* () {
            expect(yield* reasonOf(config(text))).toContain(reason)
        }),
    )

    it('routes unlisted outcomes to stop', () => {
        const feature = BUILT_IN_WORKFLOWS['feature']!

        expect(routeOf(feature, 'spec', 'published')).toBe('build')
        expect(routeOf(feature, 'build', 'check-failed')).toBe('revise')
        expect(routeOf(feature, 'build', 'gate-changed')).toBe('stop')
    })

    it('ships built-in workflows that pass validation', () =>
        Effect.runPromise(decodeConfig(`version: 1\nworkflows: ${JSON.stringify(BUILT_IN_WORKFLOWS)}\n`)))
})
