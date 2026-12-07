import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { PROBLEM_LIMIT, PROBLEM_MESSAGE_LIMIT, Spec, SpecError, listProblems } from '../index.ts'
import { makeSpecFake } from '../testing.ts'

const item = { id: 'fix-widget', body: 'Fix the widget.\n' }

describe('listProblems', () => {
    it('lists each problem with its path', () => {
        expect(listProblems([{ path: 'a/spec.md', message: 'no scenario' }, { message: 'no deltas' }])).toBe(
            '- a/spec.md: no scenario\n- no deltas',
        )
    })

    it('bounds the number and length of problems', () => {
        const problems = Array.from({ length: PROBLEM_LIMIT + 7 }, () => ({ message: 'x'.repeat(10_000) }))
        const lines = listProblems(problems).split('\n')

        expect(lines).toHaveLength(PROBLEM_LIMIT + 1)
        expect(lines[0]).toHaveLength(2 + PROBLEM_MESSAGE_LIMIT)
        expect(lines.at(-1)).toBe('- … 7 more not shown')
    })
})

describe('Spec fake', () => {
    it.effect('describes a draft and reads problems from the check output', () =>
        Effect.gen(function* () {
            const spec = yield* Spec
            const draft = spec.draft(item)

            expect(draft.directory).toBe('specs/fix-widget')
            expect(draft.prompt).toContain('Fix the widget.')
            expect(spec.check(item)).toBe('check-spec fix-widget')
            expect(spec.revise(item, 'check exited 1')).toEqual({
                directory: 'specs/fix-widget',
                prompt: expect.stringContaining('check exited 1'),
            })
            expect(yield* spec.problems(item, { exitCode: 1, stdout: 'bad', stderr: '' })).toEqual([{ message: 'bad' }])
            expect(yield* Effect.flip(spec.problems(item, { exitCode: 1, stdout: '', stderr: '' }))).toBeInstanceOf(
                SpecError,
            )
            expect(spec.repairPrompt(item, [{ message: 'bad' }])).toContain('- bad')
            expect(spec.implementation('fix-widget')).toEqual({
                directory: 'specs/fix-widget',
                prompt: 'Implement specs/fix-widget',
                editable: ['tasks.md'],
            })
            expect(spec.conformance('fix-widget')).toEqual({
                directory: 'specs/fix-widget',
                prompt: 'Compare the code with specs/fix-widget',
            })
            expect(spec.archive('fix-widget')).toEqual({
                directory: 'specs/fix-widget',
                command: 'archive-spec fix-widget',
                paths: ['specs/'],
            })
        }).pipe(
            Effect.provide(
                makeSpecFake((_, stdout) =>
                    stdout === ''
                        ? Effect.fail(new SpecError({ detail: 'empty' }))
                        : Effect.succeed([{ message: stdout }]),
                ),
            ),
        ),
    )
})
