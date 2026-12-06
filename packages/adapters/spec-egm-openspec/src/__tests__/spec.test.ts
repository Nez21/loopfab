import { describe, expect, it } from '@effect/vitest'
import { PROBLEM_LIMIT, Spec, SpecError } from '@loopfab/contracts'
import { Effect } from 'effect'

import { makeOpenSpec } from '../index.ts'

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

const output = (validateText: string, statusText: string, exitCode = 0) => ({
    exitCode,
    stdout: `${validateText}\n\u{1E}\n${statusText}\n`,
    stderr: '',
})

const check = (stdout: ReturnType<typeof output>) =>
    Effect.gen(function* () {
        const spec = yield* Spec

        return yield* spec.problems(item, stdout)
    }).pipe(Effect.provide(makeOpenSpec()))

describe('OpenSpec drafts', () => {
    it.effect('maps Elephant planning to the native change and assigns the upstream Goldfish lenses', () =>
        Effect.gen(function* () {
            const spec = yield* Spec
            const draft = spec.draft(item)

            expect(draft.directory).toBe('openspec/changes/fix-widget')
            expect(draft.prompt).toContain('OpenSpec change `fix-widget`')
            expect(draft.prompt).toContain('/opt/loopfab/openspec-propose/SKILL.md')
            expect(draft.prompt).toContain('/opt/loopfab/egm/skills/egm-draft/SKILL.md')
            expect(draft.prompt).toContain('Write only under `openspec/changes/fix-widget/`')
            expect(draft.prompt).toContain('Make the widget blue.')
            expect(draft.reviewers).toEqual([
                { id: 'behavior', prompt: expect.stringContaining('feature-spec-standard.md') },
                { id: 'task-readiness', prompt: expect.stringContaining('implementation-readiness-standard.md') },
            ])
            expect(spec.check(item)).toBe(
                String.raw`openspec validate 'fix-widget' --strict --json --no-interactive --no-color; printf '\n\036\n'; openspec status --change 'fix-widget' --json --no-color`,
            )
        }).pipe(Effect.provide(makeOpenSpec())),
    )

    it.effect('revises the change in place from feedback with the same reviewers', () =>
        Effect.gen(function* () {
            const spec = yield* Spec
            const revision = spec.revise(item, 'The check `pnpm test` exited with code 1.')

            expect(revision.directory).toBe('openspec/changes/fix-widget')
            expect(revision.prompt).toContain('revising OpenSpec change `fix-widget` in `openspec/changes/fix-widget/`')
            expect(revision.prompt).toContain('The check `pnpm test` exited with code 1.')
            expect(revision.prompt).toContain('Make the widget blue.')
            expect(revision.prompt).toContain('/opt/loopfab/egm/skills/egm-resolve/SKILL.md')
            expect(revision.prompt).toContain('Do not implement, approve, apply, or archive the change.')
            expect(revision.reviewers).toEqual(spec.draft(item).reviewers)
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
