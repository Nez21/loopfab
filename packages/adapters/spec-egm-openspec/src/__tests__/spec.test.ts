import { describe, expect, it } from '@effect/vitest'
import { PROBLEM_LIMIT, Spec, SpecError } from '@loopfab/contracts'
import { Effect } from 'effect'

import { isOpenSpecProject, makeOpenSpec } from '../index.ts'

const item = { id: 'fix-widget', body: 'Make the widget blue.\n' }

const validate = (isValid: boolean, issues: readonly object[] = [], id = 'fix-widget') =>
    JSON.stringify({
        items: [{ id, type: 'change', valid: isValid, issues, durationMs: 3 }],
        summary: { totals: { items: 1 } },
        version: '1.0',
    })

const artifact = (outputPath: string, isPresent: boolean) => ({
    outputPath,
    resolvedOutputPath: `/work/openspec/changes/fix-widget/${outputPath}`,
    existingOutputPaths: isPresent ? [`/work/openspec/changes/fix-widget/${outputPath}`] : [],
})

const status = (missing: readonly string[] = []) =>
    JSON.stringify({
        changeName: 'fix-widget',
        artifactPaths: Object.fromEntries(
            ['proposal.md', 'specs/**/*.md', 'design.md', 'tasks.md'].map((path) => [
                path.split(/[./]/, 1)[0],
                artifact(path, !missing.includes(path)),
            ]),
        ),
        isPlanningComplete: missing.length === 0,
    })

const output = (validateText: string, statusText: string, exitCode = 0, paths: readonly string[] = []) => ({
    exitCode,
    stdout: `${validateText}\n\u{1E}\n${statusText}\n\u{1E}\n${paths.map((path) => `${path}\0`).join('')}`,
    stderr: '',
})

const check = (stdout: ReturnType<typeof output>) =>
    Effect.gen(function* () {
        const spec = yield* Spec

        return yield* spec.problems(item, stdout)
    }).pipe(Effect.provide(makeOpenSpec()))

it.effect('rejects a private brief inside the change but not a schema-declared artifact', () =>
    Effect.gen(function* () {
        const root = '/work/openspec/changes/fix-widget'
        const found = yield* check(output(validate(true), status(), 0, [`${root}/proposal.md`, `${root}/brief.md`]))
        expect(found).toEqual([
            {
                path: 'openspec/changes/fix-widget/brief.md',
                message: 'not an artifact declared by the OpenSpec schema',
            },
        ])
    }),
)

describe('OpenSpec drafts', () => {
    it.effect('maps Elephant planning to the native change and applies the brainstorming decision rule', () =>
        Effect.gen(function* () {
            const spec = yield* Spec
            const draft = spec.draft(item)

            expect(draft.directory).toBe('openspec/changes/fix-widget')
            expect(draft.prompt).toContain('OpenSpec change `fix-widget`')
            expect(draft.prompt).toContain('/opt/loopfab/openspec-propose/SKILL.md')
            expect(draft.prompt).toContain('/opt/loopfab/egm/skills/egm-draft/SKILL.md')
            expect(draft.prompt).toContain('Write only under `openspec/changes/fix-widget/`')
            expect(draft.prompt).toContain('Make the widget blue.')
            expect(draft.prompt).toContain('Draft directly if the problem, in/out scope, observable behavior')
            expect(draft.prompt).toContain('Brainstorm only when a missing answer or competing option')
            expect(draft.prompt).toContain('/opt/loopfab/egm/skills/egm-brainstorm/SKILL.md')
            expect(draft.prompt).toContain('explicit readiness on an anchored hypothesis')
            expect(draft.prompt).toContain('explicit alignment on the synthesized brief')
            expect(draft.prompt).toContain('Reopen only if new evidence changes the direction')
            expect(draft.prompt).toContain('Exhausting the interview budget is not approval')
        }).pipe(Effect.provide(makeOpenSpec())),
    )

    it.effect('revises the change in place with the same brainstorming and review support', () =>
        Effect.gen(function* () {
            const spec = yield* Spec
            const revision = spec.revise(item, 'The check `pnpm test` exited with code 1.')

            expect(revision.directory).toBe('openspec/changes/fix-widget')
            expect(revision.prompt).toContain('revising OpenSpec change `fix-widget` in `openspec/changes/fix-widget/`')
            expect(revision.prompt).toContain('The check `pnpm test` exited with code 1.')
            expect(revision.prompt).toContain('Make the widget blue.')
            expect(revision.prompt).toContain('/opt/loopfab/egm/skills/egm-resolve/SKILL.md')
            expect(revision.prompt).toContain('Do not implement, approve, apply, or archive the change.')
            const draft = spec.draft(item)
            expect(revision.prompt).toContain('Brainstorm only when a missing answer or competing option')
            expect(revision.prompt).toContain('explicit alignment on the synthesized brief')
            expect(revision.brainstorm).toEqual(draft.brainstorm)
            expect(revision.review).toEqual(draft.review)
        }).pipe(Effect.provide(makeOpenSpec())),
    )

    it.effect('wraps upstream brainstorm synthesis and keeps reviewer instructions fresh and hypothesis-free', () =>
        Effect.gen(function* () {
            const spec = yield* Spec
            const { brainstorm } = spec.draft(item)

            expect(brainstorm?.prompt).toContain('/opt/loopfab/egm/skills/egm-brainstorm/SKILL.md')
            expect(brainstorm?.prompt).toContain('fresh, isolated sessions')
            expect(brainstorm?.prompt).toContain('Do not write a second dispatch request or call native subagents')
            expect(brainstorm?.prompt).toContain('confirmed hypothesis supplied by Loopfab')
            expect(brainstorm?.prompt).toContain('synthesize them into the upstream concepts brief')
            expect(brainstorm?.prompt).toContain('Keep it private, outside the OpenSpec artifacts')
            expect(brainstorm?.prompt).toContain('confirm alignment before carrying the settled decisions')
            expect(brainstorm?.reviewers).toEqual(
                [
                    ['design', 'design_critic'],
                    ['codebase-details', 'codebase_details'],
                    ['zoom-out', 'zoom_out'],
                    ['comprehension', 'comprehension'],
                    ['implementation-readiness', 'implementation_readiness'],
                    ['structural', 'structural'],
                    ['inventive-catalyst', 'inventive_catalyst'],
                ].map(([id, persona]) => ({
                    id,
                    prompt: `Read \`/opt/loopfab/egm/agents/${persona}.md\` and apply it in BRAINSTORM mode.`,
                })),
            )
        }).pipe(Effect.provide(makeOpenSpec())),
    )

    it.effect('wraps uninterrupted upstream review and declares only the fixed stage boundaries', () =>
        Effect.gen(function* () {
            const spec = yield* Spec
            const { review } = spec.draft(item)
            const plan = review?.stages ?? []
            const assignments = plan.flatMap((stage) => stage.assignments)
            const ids = assignments.map(({ id }) => id)

            expect(review?.prompt).toContain('/opt/loopfab/egm/skills/egm-review/SKILL.md')
            expect(review?.prompt).toContain('`uninterrupted` mode')
            expect(review?.prompt).toContain('`/tmp/loopfab-review-input/target.md` as TargetFile')
            expect(review?.prompt).toContain('`## Detailed Implementation Plan`')
            expect(review?.prompt).toContain(
                'Request dispatch for exactly the current stage through the Loopfab protocol',
            )
            expect(review?.prompt).toContain('instead of spawning native children')
            expect(review?.prompt).toContain('Do not pause for approvals, revise the candidate, implement, or publish')
            expect(review?.implementationFile).toBe('tasks.md')
            expect(review?.implementationHeading).toBe('Detailed Implementation Plan')
            expect(plan.map(({ name, assignments }) => [name, assignments.map(({ id }) => id)])).toEqual([
                ['Initial Zoom Out', ['initial-zoom-out', 'inventive-catalyst']],
                ['Comprehension', ['comprehension']],
                ['Critic', ['design-critic', 'structural', 'feature-style']],
                ['Intermediate Zoom Out', ['intermediate-zoom-out']],
                ['Implementation Readiness', ['implementation-readiness', 'codebase-details', 'implementation-style']],
            ])
            expect(new Set(ids).size).toBe(10)
            expect(ids.every((id) => /^[a-z-]{1,25}$/.test(id))).toBe(true)

            const fixedPrompts = assignments.filter(({ prompt }) => prompt !== undefined)
            expect(fixedPrompts.map(({ id }) => id)).toEqual(['comprehension'])
            const comprehensionPrompt = fixedPrompts[0]?.prompt
            expect(comprehensionPrompt).toContain('/opt/loopfab/egm/agents/comprehension.md')
            expect(comprehensionPrompt).toContain(
                'review only the supplied draft at `/tmp/loopfab-review-input/target.md`',
            )
            expect(comprehensionPrompt).toContain('Do not consult outside context or use a document standard')
            expect(comprehensionPrompt).not.toContain(item.body)
            expect(assignments.filter(({ workspace }) => workspace === 'draft').map(({ id }) => id)).toEqual([
                'comprehension',
            ])
            const reportKinds = assignments.flatMap(({ id, report }) => (report === undefined ? [] : [[id, report]]))
            const reportInputs = assignments.flatMap(({ id, priorReports }) =>
                priorReports === undefined ? [] : [[id, priorReports]],
            )
            expect(reportKinds).toEqual([
                ['initial-zoom-out', 'false-compromise'],
                ['comprehension', 'comprehension'],
            ])
            expect(reportInputs).toEqual([['intermediate-zoom-out', ids.slice(0, 6)]])
        }).pipe(Effect.provide(makeOpenSpec())),
    )

    it.effect('bounds the repair prompt', () =>
        Effect.gen(function* () {
            const spec = yield* Spec
            const prompt = spec.repairPrompt(
                item,
                Array.from({ length: PROBLEM_LIMIT + 3 }, (_, index) => ({ message: `problem ${index}` })),
            )

            expect(prompt).toContain('- problem 0')
            expect(prompt).not.toContain(`problem ${PROBLEM_LIMIT}`)
            expect(prompt).toContain('- … 3 more not shown')
            expect(prompt).toContain('openspec validate fix-widget --strict')
        }).pipe(Effect.provide(makeOpenSpec())),
    )
})

describe('OpenSpec implementation', () => {
    it.effect('implements the change through its tasks without touching the rest of the folder', () =>
        Effect.gen(function* () {
            const spec = yield* Spec
            const implementation = spec.implementation('add-farewell')

            expect(implementation.directory).toBe('openspec/changes/add-farewell')
            expect(implementation.editable).toEqual(['tasks.md'])
            expect(implementation.prompt).toContain('openspec instructions apply --change add-farewell')
            expect(implementation.prompt).toContain('openspec/changes/add-farewell/tasks.md')
            expect(implementation.prompt).toContain('do not archive the change')
        }).pipe(Effect.provide(makeOpenSpec())),
    )
})

describe('OpenSpec conformance', () => {
    it.effect('checks the change for completeness, correctness and coherence without changing it', () =>
        Effect.gen(function* () {
            const conformance = (yield* Spec).conformance('add-farewell')

            expect(conformance.directory).toBe('openspec/changes/add-farewell')
            expect(conformance.prompt).toContain('openspec/changes/add-farewell/')
            expect(conformance.prompt).toContain('completeness:')
            expect(conformance.prompt).toContain('correctness:')
            expect(conformance.prompt).toContain('coherence:')
            expect(conformance.prompt).toContain('Do not run `openspec archive` or change any file.')
        }).pipe(Effect.provide(makeOpenSpec())),
    )
})

describe('OpenSpec archive', () => {
    it.effect('archives the change only under openspec after its tasks are done', () =>
        Effect.gen(function* () {
            const spec = yield* Spec
            const archive = spec.archive('add-farewell')

            expect(archive.directory).toBe('openspec/changes/add-farewell')
            expect(archive.paths).toEqual(['openspec/'])
            expect(archive.command).toContain("openspec instructions apply --change 'add-farewell' --json")
            expect(archive.command).toContain("openspec archive 'add-farewell' --yes")
            expect(archive.command).toContain('openspec validate --specs --strict')
            expect(archive.command.indexOf('instructions apply')).toBeLessThan(archive.command.indexOf('archive '))
            expect(spec.draft({ id: 'add-farewell', body: 'x' }).prompt).toContain('## Purpose')
            expect(spec.revise({ id: 'add-farewell', body: 'x' }, 'y').prompt).toContain('## Purpose')
        }).pipe(Effect.provide(makeOpenSpec())),
    )

    it.effect('asks for scenarios an acceptance test can observe', () =>
        Effect.gen(function* () {
            const spec = yield* Spec
            const prompts = [
                spec.draft({ id: 'add-farewell', body: 'x' }).prompt,
                spec.revise({ id: 'add-farewell', body: 'x' }, 'y').prompt,
            ]

            for (const prompt of prompts) {
                expect(prompt).toContain('an outcome an automated acceptance test can observe')
                expect(prompt).toContain('Name concrete values')
                expect(prompt).toContain('Do not add tasks that write, update or delete acceptance tests')
            }
        }).pipe(Effect.provide(makeOpenSpec())),
    )
})

describe('OpenSpec check output', () => {
    it.effect('passes a valid and complete change', () =>
        Effect.gen(function* () {
            expect(yield* check(output(validate(true), status()))).toEqual([])
        }),
    )

    it.effect('turns every validation issue into a problem', () =>
        Effect.gen(function* () {
            const issues = [
                { level: 'WARNING', path: 'w/spec.md', message: 'ADDED "W" should contain SHALL or MUST' },
                { level: 'ERROR', path: 'w/spec.md', message: 'ADDED "W" must include at least one scenario' },
                { level: 'ERROR', path: 'file', message: 'Change must have at least one delta.' },
            ]

            expect(yield* check(output(validate(false, issues), status(), 1))).toEqual([
                {
                    path: 'openspec/changes/fix-widget/specs/w/spec.md',
                    message: 'WARNING: ADDED "W" should contain SHALL or MUST',
                },
                {
                    path: 'openspec/changes/fix-widget/specs/w/spec.md',
                    message: 'ERROR: ADDED "W" must include at least one scenario',
                },
                { message: 'ERROR: Change must have at least one delta.' },
            ])
        }),
    )

    it.effect('names planned artifacts with no file', () =>
        Effect.gen(function* () {
            expect(yield* check(output(validate(true), status(['design.md', 'tasks.md'])))).toEqual([
                { path: 'openspec/changes/fix-widget/design.md', message: 'the design artifact is missing' },
                { path: 'openspec/changes/fix-widget/tasks.md', message: 'the tasks artifact is missing' },
            ])
        }),
    )

    it.effect.each([
        [
            'an unknown change',
            JSON.stringify({ status: [{ severity: 'error', code: 'unknown_item', message: "Unknown item 'x'." }] }),
        ],
        ['another change', validate(true, [], 'other')],
    ])('reports a missing change folder for %s', ([, validateText]) =>
        Effect.gen(function* () {
            expect(yield* check(output(validateText, 'not json', 1))).toEqual([
                { message: 'the change folder openspec/changes/fix-widget was not found' },
            ])
        }),
    )

    it.effect('does not pass an invalid change without issues', () =>
        Effect.gen(function* () {
            expect(yield* check(output(validate(false), status(), 1))).toEqual([
                { message: 'openspec validate reported the change invalid without issues' },
            ])
        }),
    )

    it.effect.each<readonly [string, ReturnType<typeof output>, string]>([
        ['no separator', { exitCode: 1, stdout: validate(true), stderr: '' }, 'no separator'],
        ['unreadable validate output', output('Error: boom', status()), 'openspec validate'],
        ['unreadable status output', output(validate(true), '{}'), 'openspec status'],
    ])('fails the check on %s', ([, stdout, detail]) =>
        Effect.gen(function* () {
            const error = yield* Effect.flip(check(stdout))

            expect(error).toBeInstanceOf(SpecError)
            expect(error.detail).toContain(detail)
        }),
    )
})

const delta = (spec: string, operation: string, name: string, scenarios: readonly string[]) => {
    const requirement = {
        name,
        text: `${name} SHALL hold.`,
        scenarios: scenarios.map((scenario) => ({
            name: scenario,
            rawText: `- **WHEN** ${scenario}\n- **THEN** it holds`,
        })),
    }

    return {
        spec,
        operation,
        description: `${operation} requirement: ${name}`,
        requirement,
        requirements: [requirement],
    }
}

const shown = (deltas: readonly object[], exitCode = 0) => ({
    exitCode,
    stdout: JSON.stringify({ id: 'add-farewell', title: 'add-farewell', deltaCount: deltas.length, deltas }),
    stderr: '',
})

const RENAMED = {
    spec: 'cli/greet',
    operation: 'RENAMED',
    description: 'Rename requirement from "Wave" to "Wave twice"',
    rename: { from: 'Wave', to: 'Wave twice' },
}

const mainSpec = (id: string, requirements: readonly (readonly [string, readonly string[]])[]) =>
    JSON.stringify({
        id,
        title: id,
        requirements: requirements.map(([name, scenarios]) => ({
            name,
            text: `${name} SHALL hold.`,
            scenarios: scenarios.map((scenario) => ({
                name: scenario,
                rawText: `- **WHEN** ${scenario}\n- **THEN** it holds`,
            })),
        })),
    })

const withMainSpecs = (output: { exitCode: number; stdout: string; stderr: string }, ...specs: readonly string[]) => ({
    ...output,
    stdout: [output.stdout, ...specs].join('\n\u{1E}\n'),
})

const scenarios = (output: { exitCode: number; stdout: string; stderr: string }) =>
    Effect.gen(function* () {
        const spec = yield* Spec

        return yield* spec.scenarios('add-farewell').read(output)
    }).pipe(Effect.provide(makeOpenSpec()))

describe('OpenSpec scenarios', () => {
    it.effect('shows the deltas of the change and the main specs they touch in the guest', () =>
        Effect.gen(function* () {
            const spec = yield* Spec
            const { command } = spec.scenarios('add-farewell')

            expect(command).toContain(
                "openspec show 'add-farewell' --type change --json --deltas-only --no-interactive --no-color",
            )
            expect(command).toContain("find 'openspec/changes/add-farewell/specs' -name spec.md")
            expect(command).toContain('openspec show "$capability" --type spec --json')
            expect(command).toMatch(/exit "\$shown"$/u)
        }).pipe(Effect.provide(makeOpenSpec())),
    )

    it.effect('lists the scenarios of added and modified requirements in delta order', () =>
        Effect.gen(function* () {
            const listed = yield* scenarios(
                shown([
                    delta('cli/greet', 'ADDED', 'Say farewell', ['Farewell', 'No name']),
                    delta('cli/wave', 'MODIFIED', 'Say hello', ['Hello', 'Loud', 'Quiet']),
                ]),
            )

            expect(
                listed.map(({ capability, requirement, scenario, operation }) => [
                    capability,
                    requirement,
                    scenario,
                    operation,
                ]),
            ).toEqual([
                ['cli/greet', 'Say farewell', 'Farewell', 'added'],
                ['cli/greet', 'Say farewell', 'No name', 'added'],
                ['cli/wave', 'Say hello', 'Hello', 'modified'],
                ['cli/wave', 'Say hello', 'Loud', 'modified'],
                ['cli/wave', 'Say hello', 'Quiet', 'modified'],
            ])
            expect(listed[0]).toEqual({
                capability: 'cli/greet',
                requirement: 'Say farewell',
                scenario: 'Farewell',
                operation: 'added',
                text: '- **WHEN** Farewell\n- **THEN** it holds',
            })
        }),
    )

    it.effect('lists nothing removed when the main spec is not printed', () =>
        Effect.gen(function* () {
            expect(yield* scenarios(shown([delta('cli/greet', 'REMOVED', 'Bow', []), RENAMED]))).toEqual([])
        }),
    )

    it.effect('lists the main-spec scenarios of removed, renamed and modified requirements as removed', () =>
        Effect.gen(function* () {
            const listed = yield* scenarios(
                withMainSpecs(
                    shown([
                        delta('cli/greet', 'REMOVED', 'Bow', []),
                        RENAMED,
                        delta('cli/greet', 'MODIFIED', 'Say hello', ['Hello']),
                    ]),
                    mainSpec('cli/greet', [
                        ['Bow', ['Deep bow', 'Short bow']],
                        ['Wave', ['Wave once']],
                        ['Say hello', ['Hello', 'Loud']],
                        ['Untouched', ['Stays']],
                    ]),
                ),
            )

            expect(listed.map(({ requirement, scenario, operation }) => [requirement, scenario, operation])).toEqual([
                ['Say hello', 'Hello', 'modified'],
                ['Bow', 'Deep bow', 'removed'],
                ['Bow', 'Short bow', 'removed'],
                ['Wave', 'Wave once', 'removed'],
                ['Say hello', 'Loud', 'removed'],
            ])
            expect(listed.at(-1)).toEqual({
                capability: 'cli/greet',
                requirement: 'Say hello',
                scenario: 'Loud',
                operation: 'removed',
                text: '- **WHEN** Loud\n- **THEN** it holds',
            })
        }),
    )

    it.effect.each([
        {
            name: 'an unknown change',
            output: {
                exitCode: 1,
                stdout: JSON.stringify({
                    status: [{ severity: 'error', code: 'unknown_item', message: "Unknown item 'add-farewell'." }],
                }),
                stderr: '',
            },
            detail: 'the change add-farewell was not found',
        },
        { name: 'a failed command', output: shown([], 2), detail: 'openspec show exited 2' },
        {
            name: 'unreadable output',
            output: { exitCode: 0, stdout: 'not json', stderr: '' },
            detail: 'no readable deltas',
        },
        {
            name: 'an unreadable main spec',
            output: withMainSpecs(shown([]), 'not json'),
            detail: 'no readable deltas',
        },
    ])('fails on $name', ({ output: printed, detail }) =>
        Effect.gen(function* () {
            const error = yield* Effect.flip(scenarios(printed))

            expect(error).toBeInstanceOf(SpecError)
            expect(error.detail).toContain(detail)
        }),
    )
})

describe('isOpenSpecProject', () => {
    it.each([
        ['openspec/config.yaml', true],
        ['openspec/config.yml', true],
        ['openspec/project.md', true],
        ['openspec/specs/.gitkeep', true],
        ['openspec/changes/archive/.gitkeep', true],
        ['openspec', false],
        ['openspec/README.md', false],
        ['docs/openspec/config.yaml', false],
    ])('reads %s as %s', (path, isProject) => {
        expect(isOpenSpecProject([path])).toBe(isProject)
    })
})
