import { describe, expect, it } from 'vitest'

import { diagramLines } from '../workflow-diagram.ts'
import { BUILT_IN_WORKFLOWS } from '../workflow.ts'
import type { Workflow } from '../workflow.ts'

const draw = (workflow: Workflow, maxQuestionRounds = 3) =>
    diagramLines(workflow, { theme: 'auto', maxQuestionRounds }).map((line) => line.trim())

const ARROW = /^(\w+) (==>|-\.->|<-\.->)(?:\|"(.*)"\|)? (\w+)$/u

const arrowsOf = (lines: readonly string[]) =>
    lines
        .map((line) => ARROW.exec(line))
        .filter((match) => match !== null)
        .map(([, from, arrow, , to]) => ({ from, arrow, to }))

const mainPathOf = (lines: readonly string[]) =>
    arrowsOf(lines)
        .filter(({ arrow }) => arrow === '==>')
        .map(({ to }) => to)

const hasLoop = (lines: readonly string[]) => {
    const arrows = arrowsOf(lines).filter(({ arrow }) => arrow !== '<-.->')

    const isLeadingTo = (
        from: string | undefined,
        goal: string | undefined,
        seen: ReadonlySet<string | undefined>,
    ): boolean =>
        arrows.some(
            ({ from: source, to }) =>
                source === from && (to === goal || (!seen.has(to) && isLeadingTo(to, goal, new Set([...seen, to])))),
        )

    return arrows.some(({ from }) => isLeadingTo(from, from, new Set()))
}

const CUSTOM: Workflow = {
    start: 'plan-it',
    steps: {
        'plan-it': { stage: 'spec', on: { published: 'code' } },
        code: { stage: 'build', on: { published: 'security-review' } },
        'security-review': { stage: 'review', on: { incomplete: 'done', clean: 'style-review', findings: 'code' } },
        'style-review': { stage: 'review', on: { clean: 'done', findings: 'code' } },
    },
}

const REPEATING: Workflow = {
    start: 'build',
    steps: { build: { stage: 'build', on: { published: 'done', 'check-failed': 'build' } } },
}

const ENDLESS: Workflow = {
    start: 'build',
    steps: {
        build: { stage: 'build', on: { published: 'review' } },
        review: { stage: 'review', on: { clean: 'stop', findings: 'build' } },
        audit: { stage: 'review', on: { findings: 'build' } },
    },
}

const gateOn = (paths: readonly string[]): Workflow => ({
    start: 'build',
    steps: {
        build: { stage: 'build', on: { published: 'look' } },
        look: { gate: 'approval', when: { paths }, on: { approved: 'done' } },
    },
})

describe('workflow diagram', () => {
    it('draws the built-in fix', () => {
        expect(draw(BUILT_IN_WORKFLOWS['fix']!).filter((line) => !line.startsWith('class'))).toEqual([
            'flowchart TD',
            'start(["start"])',
            'step_build["<b>build</b>"]',
            'step_review["<b>review</b>"]',
            'step_archive["<b>archive</b>"]',
            'step_repair["<b>repair</b><br/>build + feedback"]',
            'back_1(["↩ review"])',
            'done(["done"])',
            'start ==> step_build',
            'step_build ==> step_review',
            'step_review ==>|"clean<br/>incomplete"| step_archive',
            'step_archive ==> done',
            'step_review -.->|"findings"| step_repair',
            'step_repair -.-> back_1',
        ])
    })

    it('draws the built-in feature with its limits, colours and questions', () => {
        const lines = draw(BUILT_IN_WORKFLOWS['feature']!)

        expect(mainPathOf(lines)).toEqual([
            'step_spec',
            'step_build',
            'step_review',
            'step_verify',
            'step_archive',
            'done',
        ])
        expect(lines).toContain('step_repair["<b>repair</b><br/>build + feedback<br/>max runs 2"]')
        expect(lines).toContain('step_clarify["<b>clarify</b><br/>spec + feedback<br/>max runs 1<br/>may ask you"]')
        expect(lines).toContain('step_revise["<b>revise</b><br/>spec + feedback<br/>may ask you"]')
        expect(lines).toContain('step_spec <-.->|"questions / answers"| user_1')
        expect(lines.filter((line) => line.includes('"you"'))).toHaveLength(1)

        expect(lines).toContain('class step_build,step_repair,step_fix build')
    })

    it('leaves out the questions when none are allowed', () => {
        expect(draw(BUILT_IN_WORKFLOWS['feature']!, 0).join('\n')).not.toMatch(/you|questions/u)
    })

    it('follows inserted steps instead of a shortcut to done', () => {
        const lines = draw(CUSTOM)

        expect(mainPathOf(lines)).toEqual([
            'step_plan_it',
            'step_code',
            'step_security_review',
            'step_style_review',
            'done',
        ])
        expect(lines).toContain('step_security_review["<b>security-review</b><br/>review"]')
        expect(lines).toContain('step_security_review -.->|"incomplete"| done')
        expect(lines).toContain('class step_security_review,step_style_review review')
    })

    it('uses the shortest path when successful outcomes do not reach done', () => {
        const lines = draw({
            start: 'build',
            steps: {
                build: { stage: 'build', on: { published: 'review' } },
                review: { stage: 'review', on: { incomplete: 'done' } },
            },
        })

        expect(mainPathOf(lines)).toEqual(['step_build', 'step_review', 'done'])
    })

    it('ends a route of a step to itself in a node', () => {
        const lines = draw(REPEATING)

        expect(lines).toContain('back_1(["↩ build"])')
        expect(lines).toContain('step_build -.->|"check-failed"| back_1')
    })

    it('draws a workflow that cannot reach done, and marks unreachable steps', () => {
        const lines = draw(ENDLESS)

        expect(mainPathOf(lines)).toEqual([])
        expect(lines).toContain('step_review -.->|"clean"| stop')
        expect(lines).toContain('step_audit["<b>audit</b><br/>review<br/>not reachable"]')
    })

    it.each([
        ['feature', BUILT_IN_WORKFLOWS['feature']!],
        ['fix', BUILT_IN_WORKFLOWS['fix']!],
        ['custom', CUSTOM],
        ['repeating', REPEATING],
        ['endless', ENDLESS],
    ])('draws no loop in %s', (_, workflow) => {
        expect(hasLoop(draw(workflow))).toBe(false)
    })

    it('shortens and escapes the paths of a gate', () => {
        expect(draw(gateOn(['db/', 'src/*.ts', 'infra/', 'ci/']))).toContain(
            'step_look{{"<b>look</b><br/>approval<br/>only for db/, src/*.ts, 2 more"}}',
        )
        expect(draw(gateOn(['data/"raw"/**']))).toContain(
            'step_look{{"<b>look</b><br/>approval<br/>only for data/#34;raw#34;/**"}}',
        )
    })

    it.each([
        ['light', '#e0f2fe'],
        ['dark', '#0c4a6e'],
    ] as const)('sets the page colours of the %s theme', (theme, fill) => {
        const lines = diagramLines(BUILT_IN_WORKFLOWS['fix']!, { theme, maxQuestionRounds: 3 })

        expect(lines.slice(0, 3)).toEqual(['---', 'config:', '  theme: base'])
        expect(lines).toContain(`    darkMode: ${theme === 'dark'}`)
        expect(lines.find((line) => line.includes('classDef build'))).toContain(`fill:${fill}`)
    })
})

const auditWith = (script: string): Workflow => ({
    start: 'build',
    steps: {
        build: { stage: 'build', on: { published: 'audit' } },
        audit: { script, maxRuns: 2, on: { failed: 'build', passed: 'done' } },
    },
})

describe('script steps in the diagram', () => {
    it('puts a passed script on the main path in its own colour', () => {
        const lines = draw(auditWith('pnpm audit'))

        expect(mainPathOf(lines)).toEqual(['step_build', 'step_audit', 'done'])
        expect(lines).toContain('step_audit["<b>audit</b><br/>script<br/>pnpm audit<br/>max runs 2"]')
        expect(lines).toContain('class step_audit script')
    })

    it.each([
        ['a long command', 'x'.repeat(41), `${'x'.repeat(40)} …`],
        ['a command of several lines', '\nset -e\npnpm audit\n', 'set -e …'],
        ['special characters', 'a "b" <c> | #', 'a #34;b#34; #60;c#62; #124; #35;'],
    ])('shows %s', (_name, script, shown) => {
        expect(draw(auditWith(script)).join('\n')).toContain(`<br/>${shown}<br/>`)
    })
})
