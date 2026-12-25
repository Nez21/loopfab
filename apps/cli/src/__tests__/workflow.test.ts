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

const workflowOf = (text: string, name: string) =>
    decodeConfig(config(text)).pipe(Effect.map((decoded) => workflowsOf(decoded)[name]))

describe('workflows that extend a built-in', () => {
    it.effect('inherits the whole built-in when only extends is set', () =>
        Effect.gen(function* () {
            expect(yield* workflowOf('  mine:\n    extends: feature\n', 'mine')).toEqual(BUILT_IN_WORKFLOWS['feature'])
        }),
    )

    it.effect('adds an approval gate to feature and keeps the other steps', () =>
        Effect.gen(function* () {
            const workflow = yield* workflowOf(
                '  feature:\n    extends: feature\n    steps:\n      spec: { on: { published: approve } }\n' +
                    '      approve: { gate: approval, on: { approved: build, rejected: revise } }\n',
                'feature',
            )
            const builtIn = BUILT_IN_WORKFLOWS['feature']!

            expect(workflow).toEqual({
                ...builtIn,
                steps: {
                    ...builtIn.steps,
                    spec: { stage: 'spec', on: { published: 'approve' } },
                    approve: { gate: 'approval', on: { approved: 'build', rejected: 'revise' } },
                },
            })
            expect(workflow!.maxSteps).toBe(12)
        }),
    )

    it.effect('patches one route and keeps the other routes of the step', () =>
        Effect.gen(function* () {
            const workflow = yield* workflowOf(
                '  strict:\n    extends: feature\n    steps:\n      review: { on: { incomplete: stop } }\n',
                'strict',
            )

            expect(routeOf(workflow!, 'review', 'incomplete')).toBe('stop')
            expect(routeOf(workflow!, 'review', 'clean')).toBe('verify')
            expect(routeOf(workflow!, 'review', 'findings')).toBe('fix')
        }),
    )

    it.effect('replaces feedback and maxRuns of a patched stage step', () =>
        Effect.gen(function* () {
            const workflow = yield* workflowOf(
                '  patient:\n    extends: feature\n    maxSteps: 16\n    steps:\n      repair: { maxRuns: 4 }\n',
                'patient',
            )

            expect(workflow!.maxSteps).toBe(16)
            expect(workflow!.steps['repair']).toEqual({
                stage: 'build',
                feedback: true,
                maxRuns: 4,
                on: { published: 'review' },
            })
        }),
    )

    it.effect('removes a step set to null', () =>
        Effect.gen(function* () {
            const workflow = yield* workflowOf(
                '  plain:\n    extends: feature\n    steps:\n      clarify: null\n      verify: { on: { plan-disputed: stop } }\n',
                'plain',
            )

            expect(Object.keys(workflow!.steps)).not.toContain('clarify')
            expect(routeOf(workflow!, 'verify', 'plan-disputed')).toBe('stop')
            expect(routeOf(workflow!, 'verify', 'failed')).toBe('repair')
        }),
    )

    it.effect('replaces an inherited step with a full step', () =>
        Effect.gen(function* () {
            const workflow = yield* workflowOf(
                '  quick:\n    extends: fix\n    start: build\n    steps:\n      review: { stage: review, on: { clean: done } }\n',
                'quick',
            )

            expect(workflow!.steps['review']).toEqual({ stage: 'review', on: { clean: 'done' } })
            expect(workflow!.maxSteps).toBeUndefined()
        }),
    )

    it.effect.each([
        [
            'an unknown built-in',
            '  w:\n    extends: release\n',
            'workflows.w.extends: no built-in workflow named release (built-in: feature, fix)',
        ],
        [
            'a patch of a missing step',
            '  w:\n    extends: fix\n    steps:\n      verify: { maxRuns: 3 }\n',
            'workflows.w.steps.verify: fix has no such step to patch',
        ],
        [
            'a removal of a missing step',
            '  w:\n    extends: fix\n    steps:\n      clarify: null\n',
            'workflows.w.steps.clarify: fix has no such step to remove',
        ],
        [
            'a route to a removed step',
            '  w:\n    extends: feature\n    steps:\n      repair: null\n',
            'workflows.w.steps.verify.on.failed: no step named repair',
        ],
        [
            'maxRuns on an archive step',
            '  w:\n    extends: fix\n    steps:\n      archive: { maxRuns: 1 }\n',
            'workflows.w.steps.archive.maxRuns: the archive step takes only on in a patch',
        ],
        [
            'feedback patched onto an archive step',
            '  v:\n    extends: feature\n    steps:\n      archive: { feedback: true }\n',
            'workflows.v.steps.archive.feedback: the archive step takes only on in a patch',
        ],
        [
            'an extends of a configured workflow',
            '  w:\n    extends: feature\n    steps:\n      spec: { on: { published: g } }\n      g: { gate: approval, on: { approved: build } }\n  v:\n    extends: w\n',
            'workflows.v.extends: no built-in workflow named w',
        ],
        [
            'a step with two kinds',
            '  w:\n    extends: feature\n    steps:\n      spec: { stage: build, gate: approval }\n',
            'workflows.w',
        ],
        [
            'feedback patched onto a review step',
            '  w:\n    extends: feature\n    steps:\n      review: { feedback: true }\n',
            'workflows.w.steps.review.feedback: review steps take no feedback',
        ],
    ])('refuses %s', ([, text, reason]) =>
        Effect.gen(function* () {
            expect(yield* reasonOf(config(text))).toContain(reason)
        }),
    )
})

const gateLoop = (steps: string) => reasonOf(config(`  w:\n    start: a\n    steps:\n${steps}`))
const BUILD_TO = (target: string) => `      a: { stage: build, on: { published: ${target} } }\n`

describe('gates with paths', () => {
    it.effect('replaces groups in the paths of a gate', () =>
        Effect.gen(function* () {
            const decoded = yield* decodeConfig(
                'version: 1\npaths: { db: [migrations/, "*.sql"] }\nworkflows:\n  w:\n    start: a\n    steps:\n' +
                    BUILD_TO('g') +
                    '      g: { gate: approval, when: { paths: ["@db", infra/] }, on: { approved: done } }\n',
            )

            expect(workflowsOf(decoded)['w']!.steps['g']).toMatchObject({
                when: { paths: ['migrations/', '*.sql', 'infra/'] },
            })
        }),
    )

    it.effect.each([
        [
            'an unknown group',
            BUILD_TO('g') + '      g: { gate: approval, when: { paths: ["@db"] } }\n',
            'workflows.w.steps.g.when.paths: no path group named @db',
        ],
        [
            'an empty list',
            BUILD_TO('g') + '      g: { gate: approval, when: { paths: [] } }\n',
            'workflows.w.steps.g.when.paths: needs at least one path',
        ],
        ['when on a stage step', '      a: { stage: build, when: { paths: [src/] } }\n', 'workflows.w.steps.a'],
        [
            'two gates that approve each other',
            BUILD_TO('g') +
                '      g: { gate: approval, when: { paths: [a/] }, on: { approved: h } }\n' +
                '      h: { gate: approval, when: { paths: [b/] }, on: { approved: g } }\n',
            'workflows.w.steps: g, h can loop without running a stage',
        ],
        [
            'an archive step that routes to itself',
            BUILD_TO('z') + '      z: { tool: archive, on: { archived: done, archive-failed: z } }\n',
            'workflows.w.steps: z can loop without running a stage',
        ],
    ])('refuses %s', ([, steps, reason]) =>
        Effect.gen(function* () {
            expect(yield* gateLoop(steps)).toContain(reason)
        }),
    )

    it.effect.each([
        [
            'a loop through a build',
            BUILD_TO('g') + '      g: { gate: approval, when: { paths: [a/] }, on: { approved: a } }\n',
        ],
        [
            'a gate that always waits and routes to itself',
            BUILD_TO('g') + '      g: { gate: approval, on: { approved: done, rejected: g } }\n',
        ],
    ])('accepts %s', ([, steps]) => decodeConfig(config(`  w:\n    start: a\n    steps:\n${steps}`)))
})

const AUDIT_STEP =
    '{ script: pnpm audit, image: node, timeoutSeconds: 60, allow: ["registry.npmjs.org:443"], cpus: 2, memoryMib: 512, maxRuns: 2, on: { passed: verify, failed: repair } }'

describe('script steps in the config', () => {
    it.effect('accepts every key, in a step added to an extended workflow', () =>
        Effect.gen(function* () {
            const workflow = yield* workflowOf(
                `  audited:\n    extends: feature\n    steps:\n      review: { on: { clean: audit } }\n      audit: ${AUDIT_STEP}\n`,
                'audited',
            )

            expect(workflow!.steps['audit']).toEqual({
                script: 'pnpm audit',
                image: 'node',
                timeoutSeconds: 60,
                allow: ['registry.npmjs.org:443'],
                cpus: 2,
                memoryMib: 512,
                maxRuns: 2,
                on: { passed: 'verify', failed: 'repair' },
            })
        }),
    )

    it.effect.each([
        ['an unknown outcome', '{ script: ls, on: { published: done } }', 'steps.s.on.published: not an outcome of'],
        ['an empty script', '{ script: "  " }', 'workflows.w.steps.s'],
        ['feedback', '{ script: ls, feedback: true }', 'workflows.w.steps.s'],
        ['a second kind', '{ script: ls, stage: build }', 'workflows.w.steps.s'],
        ['a host without a port', '{ script: ls, allow: [example.com] }', 'workflows.w.steps.s'],
    ])('refuses %s', ([, step, reason]) =>
        Effect.gen(function* () {
            const text = config(
                `  w:\n    start: a\n    steps:\n      a: { stage: build, on: { published: s } }\n      s: ${step}\n`,
            )
            expect(yield* reasonOf(text)).toContain(reason)
        }),
    )

    it.effect('refuses a script as the start step', () =>
        Effect.gen(function* () {
            expect(yield* reasonOf(config('  w:\n    start: s\n    steps:\n      s: { script: ls }\n'))).toContain(
                'workflows.w.start: a script needs an earlier build',
            )
        }),
    )
})
