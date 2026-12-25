import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import { CONFIG_PATH, decodeConfig } from '../config.ts'
import { MAX_INSTRUCTIONS_BYTES, loadInstructions } from '../instructions.ts'
import { buildSettings, reviewSettings, specSettings, verifySettings } from '../settings.ts'

import { repositoryFixture, write } from './fixture.ts'

type Context = Parameters<typeof repositoryFixture>[0]

const BASE = 'version: 1\nagent: { model: model-a, image: image-a, cpus: 4 }\nverify: { acceptance: { command: t } }\n'

const settingsOf = (context: Context, text: string, model: Option.Option<string> = Option.none()) =>
    Effect.gen(function* () {
        const { request } = repositoryFixture(context)
        const source = { config: yield* decodeConfig(text), instructions: {}, skills: {} }
        const shared = { ...request, model, agentImage: Option.none(), agentTimeoutSeconds: Option.none() }
        const none = Option.none()

        return {
            build: (yield* buildSettings(shared, source)).agent,
            spec: (yield* specSettings(
                { ...shared, checkTimeoutSeconds: none, maxQuestionRounds: none, answers: none },
                source,
            )).agent,
            review: (yield* reviewSettings({ ...shared, id: 'fix-widget', rounds: none, effort: none }, source)).agent,
            verify: (yield* verifySettings(
                { ...shared, id: 'fix-widget', acceptance: { command: none, timeoutSeconds: none } },
                source,
            )).agent,
        }
    })

const DEPENDENCIES = `dependencies:
  key: [package.json]
  cache: [/cache]
  fetch: { command: npm ci, allow: ["registry.npmjs.org:443"] }
  agentNetwork: true
`

describe('stage agent settings', () => {
    it.effect('uses the model of the stage and the shared model elsewhere', (context) =>
        Effect.gen(function* () {
            const settings = yield* settingsOf(context, `${BASE}review: { agent: { model: model-b } }\n`)

            expect(Object.entries(settings).map(([stage, { model }]) => [stage, model])).toEqual([
                ['build', 'model-a'],
                ['spec', 'model-a'],
                ['review', 'model-b'],
                ['verify', 'model-a'],
            ])
        }),
    )

    it.effect('inherits the keys a stage leaves out', (context) =>
        Effect.gen(function* () {
            const { build, spec } = yield* settingsOf(
                context,
                `${BASE}build: { check: { command: t }, agent: { memoryMib: 16384, timeoutSeconds: 60 } }\n`,
            )

            expect(build).toMatchObject({
                model: 'model-a',
                agentResources: { cpus: 4, memoryMib: 16_384 },
                agentTimeoutMs: 60_000,
            })
            expect(spec).toMatchObject({ agentResources: { cpus: 4 }, agentTimeoutMs: 1_800_000 })
        }),
    )

    it.effect('lets the flag win over every stage', (context) =>
        Effect.gen(function* () {
            const settings = yield* settingsOf(
                context,
                `${BASE}review: { agent: { model: model-b } }\n`,
                Option.some('model-c'),
            )

            expect(new Set(Object.values(settings).map(({ model }) => model))).toEqual(new Set(['model-c']))
        }),
    )

    it.effect('falls back to the image of the stage for checks', (context) =>
        Effect.gen(function* () {
            const { build, spec } = yield* settingsOf(context, `${BASE}build: { agent: { image: image-b } }\n`)

            expect([build.agentImage, build.checkImage]).toEqual(['image-b', 'image-b'])
            expect([spec.agentImage, spec.checkImage]).toEqual(['image-a', 'image-a'])
        }),
    )

    it.effect('closes one stage while the others reach the registry', (context) =>
        Effect.gen(function* () {
            const { build, review } = yield* settingsOf(
                context,
                `${BASE}${DEPENDENCIES}review: { agent: { allow: [] } }\n`,
            )

            expect(build.agentAllow).toEqual([{ host: 'registry.npmjs.org', port: 443 }])
            expect(review.agentAllow).toEqual([])
        }),
    )

    it.effect('replaces the shared list with the list of the stage', (context) =>
        Effect.gen(function* () {
            const text = BASE.replace('cpus: 4', 'cpus: 4, allow: ["a.example:443"]')
            const { build, spec } = yield* settingsOf(
                context,
                `${text}${DEPENDENCIES}spec: { agent: { allow: ["b.example:443"] } }\n`,
            )

            expect(spec.agentAllow).toEqual([{ host: 'b.example', port: 443 }])
            expect(build.agentAllow).toEqual([{ host: 'a.example', port: 443 }])
        }),
    )

    it.effect.each([
        ['review: { agent: { judge: {} } }', 'review.agent.judge'],
        ['build: { agent: { allow: [registry.npmjs.org] } }', 'build.agent.allow'],
        ['review: { agent: { cpus: 0 } }', 'review.agent.cpus'],
    ])('refuses %s', ([text, path]) =>
        Effect.gen(function* () {
            const refused = yield* Effect.flip(decodeConfig(`version: 1\n${text}\n`))

            expect(refused.reason).toContain(`${CONFIG_PATH}: ${path}`)
        }),
    )
})

const committed = (context: Context, arrange: (repository: string) => void) => {
    const { repository, git } = repositoryFixture(context)
    arrange(repository)
    git('add', '-A')
    git('commit', '--allow-empty', '-m', 'instructions')

    return { repository, base: git('rev-parse', 'HEAD') }
}

describe('stage instructions', () => {
    it.effect('is empty without the folder, even when the worktree has one', (context) =>
        Effect.gen(function* () {
            const { repository, base } = repositoryFixture(context)
            write(repository, '.loopfab/stages/review.md', 'Uncommitted.\n')

            expect(yield* loadInstructions(repository, base)).toEqual({})
        }),
    )

    it.effect('reads the committed text unchanged', (context) =>
        Effect.gen(function* () {
            const { repository, base } = committed(context, (root) =>
                write(root, '.loopfab/stages/build.md', '# Bản dựng\n\nUse "strict" mode.\n'),
            )

            expect(yield* loadInstructions(repository, base)).toEqual({
                build: '# Bản dựng\n\nUse "strict" mode.\n',
            })
        }),
    )

    it.effect.each([
        [
            '.loopfab/stages/reveiw.md: is not a stage instruction file; use spec.md, build.md, review.md, verify.md',
            (root: string) => write(root, '.loopfab/stages/reveiw.md', 'x'),
        ],
        [
            '.loopfab/stages: is not a stage instruction file; use spec.md, build.md, review.md, verify.md',
            (root: string) => write(root, '.loopfab/stages', 'x'),
        ],
        ['.loopfab/stages/build.md: is blank', (root: string) => write(root, '.loopfab/stages/build.md', ' \n')],
        [
            `.loopfab/stages/build.md: is larger than ${MAX_INSTRUCTIONS_BYTES} bytes`,
            (root: string) => write(root, '.loopfab/stages/build.md', 'x'.repeat(20 * 1024)),
        ],
        [
            '.loopfab/stages/build.md: is not UTF-8 text',
            (root: string) => {
                mkdirSync(join(root, '.loopfab/stages'), { recursive: true })
                writeFileSync(join(root, '.loopfab/stages/build.md'), Buffer.from([97, 255]))
            },
        ],
        [
            '.loopfab/stages/build.md: must be a regular file',
            (root: string) => {
                mkdirSync(join(root, '.loopfab/stages'), { recursive: true })
                symlinkSync('../../tracked.txt', join(root, '.loopfab/stages/build.md'))
            },
        ],
    ] as const)('refuses %s', ([reason, arrange], context) =>
        Effect.gen(function* () {
            const { repository, base } = committed(context, arrange)

            expect((yield* Effect.flip(loadInstructions(repository, base))).reason).toBe(reason)
        }),
    )
})
