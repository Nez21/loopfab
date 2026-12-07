import { describe, expect, it } from '@effect/vitest'
import { Spec } from '@loopfab/contracts'
import { Sandbox, SandboxLive } from '@loopfab/sandbox'
import { Effect, Layer } from 'effect'

import { makeOpenSpec } from '../index.ts'

const isEnabled = process.env['LOOPFAB_SPEC_SMOKE'] === '1'
const image = process.env['LOOPFAB_SPEC_SMOKE_IMAGE'] ?? ''
const item = { id: 'add-widget', body: 'Add a widget.\n' }
const change = 'openspec/changes/add-widget'

const DELTA = `## Purpose

Show a widget on the page so that visitors can see the current state.

## ADDED Requirements

### Requirement: Widget

The system SHALL show a widget.

#### Scenario: Shown

- **WHEN** the page opens
- **THEN** a widget shows
`

describe.skipIf(!isEnabled)('OpenSpec and EGM in an offline microVM', () => {
    it.live(
        'loads the prompt resources and validates a complete change without network access',
        () =>
            Effect.gen(function* () {
                if (image === '') {
                    throw new Error('Set LOOPFAB_SPEC_SMOKE_IMAGE for the spec smoke')
                }

                const spec = yield* Spec
                const sandbox = yield* Sandbox
                const vm = yield* sandbox.create({ label: 'spec-smoke', image })
                const shell = (script: string) =>
                    vm.exec({ cmd: 'sh', args: ['-c', script], cwd: '/work', timeoutMs: 60_000 })
                const problems = Effect.gen(function* () {
                    const result = yield* shell(spec.check(item))

                    return yield* spec.problems(item, result)
                })

                const drafts = [spec.draft(item), spec.revise(item, 'Revise it.')]
                const prompts = drafts.flatMap(({ prompt, brainstorm, review }) => [
                    prompt,
                    brainstorm?.prompt,
                    ...(brainstorm?.reviewers.map(({ prompt }) => prompt) ?? []),
                    review?.prompt,
                    ...(review?.stages.flatMap(({ assignments }) => assignments.map(({ prompt }) => prompt)) ?? []),
                ])
                const paths = new Set(
                    prompts.flatMap((prompt) => prompt?.match(/\/opt\/loopfab\/[\w./-]+\.md\b/g) ?? []),
                )
                const assets = yield* shell(
                    [...paths].map((path) => `test -r ${path} && test -s ${path} && test ! -w ${path}`).join(' && '),
                )
                expect(assets.exitCode, assets.stderr).toBe(0)

                const setup = yield* shell(
                    `git init -q . && openspec init --tools none --no-animation >/dev/null && mkdir -p ${change}/specs/widget && printf 'schema: spec-driven\\n' > ${change}/.openspec.yaml && printf '## Why\\nWidgets.\\n\\n## What Changes\\n- Add a widget\\n' > ${change}/proposal.md`,
                )
                expect(setup.exitCode).toBe(0)

                const incomplete = yield* problems
                expect(incomplete).toContainEqual({ message: expect.stringContaining('at least one delta') })
                expect(incomplete).toContainEqual({
                    path: `${change}/tasks.md`,
                    message: 'the tasks artifact is missing',
                })

                const filled = yield* shell(
                    `cat > ${change}/specs/widget/spec.md <<'DELTA'\n${DELTA}DELTA\nprintf '## Context\\nNone.\\n' > ${change}/design.md && printf '## 1. Widget\\n\\n- [ ] 1.1 Add the widget\\n' > ${change}/tasks.md`,
                )
                expect(filled.exitCode).toBe(0)
                expect(yield* problems).toEqual([])

                const leaked = yield* shell(`printf 'private\n' > ${change}/brief.md`)
                expect(leaked.exitCode).toBe(0)
                expect(yield* problems).toEqual([
                    { path: `${change}/brief.md`, message: 'not an artifact declared by the OpenSpec schema' },
                ])

                const archive = spec.archive(item.id)
                const unfinished = yield* shell(`rm ${change}/brief.md && ${archive.command}`)
                expect(unfinished.exitCode).not.toBe(0)
                expect(unfinished.stderr).toContain('1 of 1 tasks are not done')
                expect((yield* shell(`test -d ${change}`)).exitCode).toBe(0)

                const archived = yield* shell(`sed -i 's/- \\[ \\]/- [x]/' ${change}/tasks.md && ${archive.command}`)
                expect(archived.exitCode, archived.stderr).toBe(0)
                const moved = yield* shell(
                    `test ! -e ${change} && test -f openspec/specs/widget/spec.md && ls openspec/changes/archive`,
                )
                expect(moved.exitCode, moved.stderr).toBe(0)
                expect(moved.stdout).toMatch(/^\d{4}-\d{2}-\d{2}-add-widget$/m)
            }).pipe(Effect.scoped, Effect.provide(Layer.merge(makeOpenSpec(), SandboxLive))),
        180_000,
    )
})
