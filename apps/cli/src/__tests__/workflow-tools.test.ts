import { spawnSync } from 'node:child_process'
import { readFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { checkWorkflows, listWorkflows, showWorkflow } from '../workflow-tools.ts'

import { repositoryFixture, temporaryDirectory, write } from './fixture.ts'

const MAIN = join(import.meta.dirname, '..', 'main.ts')
const CONFIG = '.loopfab/config.yaml'
const NOTE = 'note: .loopfab/config.yaml differs from HEAD; new runs use the version at HEAD until it is committed'
const GATED =
    'version: 1\nworkflows:\n  gated:\n    extends: feature\n    steps:\n' +
    '      review: { on: { clean: look } }\n' +
    '      look: { gate: approval, when: { paths: [db/] }, on: { approved: verify, rejected: fix } }\n'

function toolsFixture(context: Parameters<typeof repositoryFixture>[0], text?: string) {
    const fixture = repositoryFixture(context)
    const warnings: string[] = []

    if (text !== undefined) {
        write(fixture.repository, CONFIG, text)
        fixture.git('add', '.loopfab')
        fixture.git('commit', '-m', 'config')
    }

    return { ...fixture, warnings, warn: (line: string) => Effect.sync(() => void warnings.push(line)) }
}

const workflow = (steps: string) => `version: 1\nworkflows:\n  w:\n    start: a\n    steps:\n${steps}`

describe('loopfab workflow check', () => {
    it.effect('accepts a repository without a config', (context) =>
        Effect.gen(function* () {
            const { repository, warn, warnings } = toolsFixture(context)

            expect(yield* checkWorkflows(repository, warn)).toEqual([
                '.loopfab/config.yaml: missing, the built-in workflows apply',
            ])
            expect(warnings).toEqual([])
        }),
    )

    it.effect('refuses an uncommitted mistake with every problem and the note about HEAD', (context) =>
        Effect.gen(function* () {
            const { repository, warn, warnings } = toolsFixture(context, 'version: 1\n')
            write(
                repository,
                CONFIG,
                workflow('      a: { stage: build, on: { published: deploy, check-failed: retry } }\n'),
            )
            const { reason } = yield* checkWorkflows(repository, warn).pipe(Effect.flip)

            expect(reason).toContain('workflows.w.steps.a.on.published: no step named deploy')
            expect(reason).toContain('workflows.w.steps.a.on.check-failed: no step named retry')
            expect(warnings).toEqual([NOTE])
        }),
    )

    it.effect('notes a config that was deleted but not committed', (context) =>
        Effect.gen(function* () {
            const { repository, git, warn, warnings } = toolsFixture(context, 'version: 1\n')
            git('rm', '--quiet', CONFIG)
            yield* checkWorkflows(repository, warn)

            expect(warnings).toEqual([NOTE])
        }),
    )

    it.effect('refuses a config that is too large or a symbolic link', (context) =>
        Effect.gen(function* () {
            const large = toolsFixture(context)
            write(large.repository, CONFIG, `version: 1\n#${'x'.repeat(64 * 1024)}\n`)
            const linked = toolsFixture(context)
            write(linked.repository, '.loopfab/other.yaml', 'version: 1\n')
            symlinkSync('other.yaml', join(linked.repository, CONFIG))

            expect((yield* checkWorkflows(large.repository, large.warn).pipe(Effect.flip)).reason).toContain(
                'is larger than 65536 bytes',
            )
            expect((yield* checkWorkflows(linked.repository, linked.warn).pipe(Effect.flip)).reason).toContain(
                'must be a regular file',
            )
        }),
    )

    it.effect.each([
        [
            'an unreachable step',
            workflow('      a: { stage: build, on: { published: done } }\n      audit: { stage: review }\n'),
            ['warning: workflows.w.steps.audit: cannot be reached from a'],
        ],
        [
            'a workflow that never ends as done',
            workflow('      a: { stage: build, on: { published: stop } }\n'),
            ['warning: workflows.w: no route reaches done'],
        ],
        [
            'a verify step without an acceptance command',
            workflow(
                '      a: { stage: build, on: { published: v } }\n      v: { stage: verify, on: { passed: done } }\n',
            ),
            ['warning: workflows.w.steps.v: needs verify.acceptance.command, or --acceptance on every run'],
        ],
        [
            'a gate on protected paths',
            'paths: { ci: [.github/] }\nbuild: { protected: ["@ci"] }\n' +
                workflow(
                    '      a: { stage: build, on: { published: g } }\n' +
                        '      g: { gate: approval, when: { paths: ["@ci", .loopfab/, src/] }, on: { approved: done } }\n',
                ),
            [
                'warning: workflows.w.steps.g.when.paths: builds may not change ".github/", ".loopfab/", so the gate never waits for it',
            ],
        ],
    ] as const)('warns about %s', ([, text, expected], context) =>
        Effect.gen(function* () {
            const { repository, warn, warnings } = toolsFixture(context, text)

            expect(yield* checkWorkflows(repository, warn)).toEqual(['.loopfab/config.yaml: valid'])
            expect(warnings).toEqual(expected)
        }),
    )

    it.effect('has no warning about the full example', (context) =>
        Effect.gen(function* () {
            const text = readFileSync(
                new URL('../../../../examples/full/.loopfab/config.yaml', import.meta.url),
                'utf8',
            )
            const { repository, warn, warnings } = toolsFixture(context, text)
            yield* checkWorkflows(repository, warn)

            expect(warnings).toEqual([])
        }),
    )

    it('exits 2 outside a Git repository', (context) => {
        const result = spawnSync(process.execPath, [MAIN, 'workflow', 'check'], {
            cwd: temporaryDirectory(context),
            encoding: 'utf8',
        })

        expect(result.status).toBe(2)
        expect(result.stderr).toContain('not inside a Git repository')
    })
})

describe('loopfab workflow show', () => {
    it.effect('lists built-in and configured workflows', (context) =>
        Effect.gen(function* () {
            const { repository, warn } = toolsFixture(context, GATED)

            expect(yield* listWorkflows(repository, warn)).toEqual([
                'feature\tbuilt-in\tstart spec\t9 steps\tmax steps 12',
                'fix\tbuilt-in\tstart build\t4 steps\tmax steps 10',
                'gated\tconfigured\tstart spec\t10 steps\tmax steps 12',
            ])
        }),
    )

    it.effect('shows an extended workflow with its inherited steps in order', (context) =>
        Effect.gen(function* () {
            const { repository, warn, warnings } = toolsFixture(context, GATED)
            const lines = yield* showWorkflow(repository, warn, 'gated')

            expect(lines.slice(0, 3)).toEqual(['workflow: gated', 'start: spec', 'max steps: 12'])
            expect(lines).toContain('repair: stage build, feedback, max runs 2')
            expect(lines.filter((line) => /^[a-z]+: (stage|tool|approval)/.test(line)).slice(0, 3)).toEqual([
                'spec: stage spec',
                'build: stage build',
                'review: stage review',
            ])
            expect(lines.join('\n')).toContain(
                'look: approval gate\n  waits only for: "db/"\n  approved -> verify\n  rejected -> fix\n',
            )
            expect(warnings).toEqual([])
        }),
    )

    it.effect('marks a step that cannot be reached', (context) =>
        Effect.gen(function* () {
            const text = workflow(
                '      audit: { stage: review }\n      a: { stage: build, on: { published: done } }\n',
            )
            const { repository, warn } = toolsFixture(context, text)
            const lines = yield* showWorkflow(repository, warn, 'w')

            expect(lines.indexOf('audit: stage review (not reachable)')).toBeGreaterThan(
                lines.indexOf('a: stage build'),
            )
        }),
    )

    it.effect('refuses an unknown name and lists the known ones', (context) =>
        Effect.gen(function* () {
            const { repository, warn } = toolsFixture(context)

            expect((yield* showWorkflow(repository, warn, 'constructor').pipe(Effect.flip)).reason).toBe(
                'no workflow named constructor (known: feature, fix)',
            )
        }),
    )

    it.effect('draws a configured workflow with the question limit of the config', (context) =>
        Effect.gen(function* () {
            const { repository, warn } = toolsFixture(context, GATED)
            const drawn = yield* showWorkflow(repository, warn, 'gated', 'auto')

            expect(drawn[0]).toBe('flowchart TD')
            expect(drawn).toContain('    step_look{{"<b>look</b><br/>approval<br/>only for db/"}}')
            expect(drawn).toContain('    step_spec <-.->|"questions / answers"| user_1')

            write(repository, CONFIG, `${GATED}spec: { maxQuestionRounds: 0 }\n`)

            expect((yield* showWorkflow(repository, warn, 'gated', 'auto')).join('\n')).not.toMatch(/you|questions/u)
        }),
    )

    it('needs a name to draw', (context) => {
        const { repository } = toolsFixture(context)
        const result = spawnSync(process.execPath, [MAIN, 'workflow', 'show', '--mermaid'], {
            cwd: repository,
            encoding: 'utf8',
        })

        expect(result.status).toBe(2)
        expect(result.stderr).toContain('--mermaid needs a workflow name')
    })

    it('needs --mermaid for a theme', (context) => {
        const { repository } = toolsFixture(context)
        const result = spawnSync(process.execPath, [MAIN, 'workflow', 'show', 'feature', '--theme', 'dark'], {
            cwd: repository,
            encoding: 'utf8',
        })

        expect(result.status).toBe(2)
        expect(result.stdout).toBe('')
        expect(result.stderr).toContain('--theme needs --mermaid')
    })

    it('rejects an unknown theme', (context) => {
        const { repository } = toolsFixture(context)
        const args = ['workflow', 'show', 'feature', '--mermaid', '--theme', 'neon']
        const result = spawnSync(process.execPath, [MAIN, ...args], { cwd: repository, encoding: 'utf8' })

        expect(result.status).toBe(1)
        expect(result.stdout).not.toContain('flowchart TD')
        expect(result.stderr).toContain('"auto" | "light" | "dark"')
    })
})

describe('script steps in loopfab workflow show', () => {
    it.effect('prints the command, limit and hosts', (context) =>
        Effect.gen(function* () {
            const text = workflow(
                '      a: { stage: build, on: { published: s } }\n' +
                    '      s: { script: "set -e\\npnpm audit", maxRuns: 2, allow: ["registry.npmjs.org:443"], on: { passed: t } }\n' +
                    '      t: { script: ls, on: { passed: done } }\n',
            )
            const { repository, warn } = toolsFixture(context, text)
            const shown = (yield* showWorkflow(repository, warn, 'w')).join('\n')

            expect(shown).toContain(
                's: script, max runs 2\n  $ set -e\n  $ pnpm audit\n  network: registry.npmjs.org:443\n  passed -> t',
            )
            expect(shown).toContain('t: script\n  $ ls\n  network: none')
        }),
    )
})
