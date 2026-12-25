import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { runBuild } from '@loopfab/build'
import { Quota } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Effect, Option } from 'effect'

import {
    CONFIG_PATH,
    EMPTY_CONFIG,
    commitMessage,
    MAX_CONFIG_BYTES,
    hasAgentNetwork,
    decodeConfig,
    dependencyChangesOf,
    loadConfig,
    protectedOf,
} from '../config.ts'
import type { Build } from '../run.ts'
import { runIssue } from '../run.ts'
import { pathRulesOf } from '../settings.ts'
import { specIssue } from '../spec.ts'
import type { SpecStation } from '../spec.ts'

import { IMAGE, buildFake, repositoryFixture, write } from './fixture.ts'

const AGENT_SKILLS = ['.agents', '.agents/skills/', '.codex', '.codex/skills/']

const FULL = `version: 1
agent:
  model: model-config
  image: image-config
  timeoutSeconds: 120
  cpus: 2
  memoryMib: 4096
build:
  check:
    command: pnpm check
    timeoutSeconds: 900
    image: check-config
    cpus: 4
    memoryMib: 8192
  maxRepairs: 1
spec:
  check:
    timeoutSeconds: 60
  maxRepairs: 0
  maxQuestionRounds: 5
`

const DEPENDENCIES = (body: string) =>
    `version: 1\ndependencies:\n  key: [Cargo.lock]\n  cache: [/root/.cargo]\n${body}`
const FETCH = '  fetch:\n    command: cargo fetch\n    allow: [index.crates.io:443]\n'

const sandbox = makeSandboxFake({
    scripts: [
        { argv: ['git'], reply: {} },
        { argv: ['rm'], reply: {} },
    ],
}).layer

const quota: Build = (input) => runBuild({ ...input, bindAgent: () => makeAgentFake(() => Effect.fail(new Quota())) })

const reasonOf = (text: string) =>
    decodeConfig(text).pipe(
        Effect.flip,
        Effect.map((refused) => refused.reason),
    )

const published = (input: Parameters<Build>[0]) =>
    ({
        _tag: 'no-changes',
        id: input.workItem.id,
        base: input.base,
        checks: [],
        candidates: [],
    }) as const

function configured(context: Parameters<typeof repositoryFixture>[0], text: string) {
    const fixture = repositoryFixture(context)
    write(fixture.repository, CONFIG_PATH, text)
    fixture.git('add', CONFIG_PATH)
    fixture.git('commit', '-m', 'config')

    return { ...fixture, base: fixture.git('rev-parse', 'HEAD') }
}

describe('decodeConfig', () => {
    it.effect('decodes every setting', () =>
        Effect.gen(function* () {
            const config = yield* decodeConfig(FULL)

            expect(config).toEqual({
                version: 1,
                agent: { model: 'model-config', image: 'image-config', timeoutSeconds: 120, cpus: 2, memoryMib: 4096 },
                build: {
                    check: {
                        command: 'pnpm check',
                        timeoutSeconds: 900,
                        image: 'check-config',
                        cpus: 4,
                        memoryMib: 8192,
                    },
                    maxRepairs: 1,
                },
                spec: { check: { timeoutSeconds: 60 }, maxRepairs: 0, maxQuestionRounds: 5 },
            })
        }),
    )

    it.effect('decodes a dependencies section with defaults for changes and agentNetwork', () =>
        Effect.gen(function* () {
            const config = yield* decodeConfig(`version: 1
dependencies:
  key: [pnpm-lock.yaml]
  cache: [/opt/pnpm-store]
  fetch:
    command: pnpm fetch --frozen-lockfile
    allow: [registry.npmjs.org:443]
`)

            expect(config.dependencies).toEqual({
                key: ['pnpm-lock.yaml'],
                cache: ['/opt/pnpm-store'],
                fetch: { command: 'pnpm fetch --frozen-lockfile', allow: ['registry.npmjs.org:443'] },
            })
            expect(dependencyChangesOf(config)).toBe('approve')
            expect(hasAgentNetwork(config)).toBe(false)
        }),
    )

    it.effect('replaces group references in build.protected', () =>
        Effect.gen(function* () {
            const config = yield* decodeConfig(
                'version: 1\npaths:\n  ci: [.github/, nx.json]\nbuild:\n  protected: ["@ci", "@types/**", "@agent-skills"]\n',
            )

            expect(protectedOf(config)).toEqual(['.github/', 'nx.json', '@types/**', ...AGENT_SKILLS])
        }),
    )

    it.effect.each([
        ['[]', []],
        ['[.agents/skills/, tools/skills/]', ['.agents/skills/', 'tools/skills/']],
    ] as const)('replaces the built-in skill group with %s', ([group, expected]) =>
        Effect.gen(function* () {
            const config = yield* decodeConfig(`version: 1\npaths:\n  agent-skills: ${group}\n`)

            expect(protectedOf(config)).toEqual(expected)
        }),
    )

    it.effect('decodes build.protected and always adds the skill folders', () =>
        Effect.gen(function* () {
            const config = yield* decodeConfig('version: 1\nbuild:\n  protected: [nx.json, "**/tsconfig*.json"]\n')

            expect(protectedOf(config)).toEqual(['nx.json', '**/tsconfig*.json', ...AGENT_SKILLS])
            expect(protectedOf(EMPTY_CONFIG)).toEqual(AGENT_SKILLS)
            expect(dependencyChangesOf(EMPTY_CONFIG)).toBe('approve')
        }),
    )

    it.effect.each([
        [DEPENDENCIES('  fetch:\n    allow: [index.crates.io:443]\n'), 'dependencies.fetch.command'],
        ['version: 1\ndependencies:\n  key: [a]\n  cache: [store]\n' + FETCH, 'dependencies.cache'],
        ['version: 1\ndependencies:\n  key: [a]\n  cache: [/a/../b]\n' + FETCH, 'dependencies.cache'],
        ['version: 1\ndependencies:\n  key: []\n  cache: [/a]\n' + FETCH, 'dependencies.key'],
        [DEPENDENCIES(FETCH + '  changes: ask\n'), 'dependencies.changes'],
        [DEPENDENCIES(FETCH + '  agentNetwork: yes\n'), 'dependencies.agentNetwork'],
        [
            DEPENDENCIES('  fetch:\n    command: cargo fetch\n    allow: [index.crates.io]\n'),
            'dependencies.fetch.allow',
        ],
        [
            DEPENDENCIES('  fetch:\n    command: cargo fetch\n    allow: [index.crates.io:443]\n    cpus: 0\n'),
            'dependencies.fetch.cpus',
        ],
        ['version: 1\nbuild:\n  protected: nx.json\n', 'build.protected'],
        [
            'version: 1\npaths:\n  ci: [nx.json]\nbuild:\n  protected: ["@cd"]\n',
            'build.protected: no path group named @cd (groups: agent-skills, ci)',
        ],
        ['version: 1\npaths:\n  ci: [nx.json]\n  all: ["@ci"]\n', 'paths.all: a group cannot refer'],
        ['version: 1\npaths:\n  CI: [nx.json]\n', 'paths.CI: a group name'],
        ['version: 1\npaths:\n  ci: nx.json\n', 'paths.ci'],
        ['version: 1\ncommits:\n  build: "feat(app): add it"\n', 'commits.build'],
        ['version: 1\ncommits:\n  merge: "{id}"\n', 'commits.merge'],
        ['version: 1\nbuild:\n  check:\n    timeoutSecs: 3\n', 'build.check.timeoutSecs'],
        ['version: 2\n', 'version'],
        ['agent:\n  model: m\n', 'version'],
        ['version: 1\nbuild:\n  maxRepairs: -1\n', 'build.maxRepairs'],
        ['version: 1\nagent:\n  timeoutSeconds: 0\n', 'agent.timeoutSeconds'],
        ['version: 1\nreview:\n  rounds: 0\n', 'review.rounds'],
        ['version: 1\nreview:\n  effort: max\n', 'review.effort'],
        ['version: 1\nreview:\n  fixSeverity: urgent\n', 'review.fixSeverity'],
        ['version: 1\nverify:\n  acceptance:\n    timeoutSeconds: 0\n', 'verify.acceptance.timeoutSeconds'],
        ['version: 1\nverify:\n  acceptance:\n    runner: x\n', 'verify.acceptance.runner'],
        ['version: 1\nagent:\n  cpus: 0\n', 'agent.cpus'],
        ['version: 1\nbuild:\n  check:\n    memoryMib: 1.5\n', 'build.check.memoryMib'],
        ['version: 1\nagent:\n  model: ""\n', 'agent.model'],
        ['version: 1\nversion: 1\n', 'Map keys must be unique'],
        ['version: 1\nagent: [\n', 'line'],
        ['version: 1\n---\nversion: 1\n', 'multiple documents'],
        ['version: &v 1\nagent:\n  timeoutSeconds: *v\n', 'aliases are not allowed'],
        ['', 'is empty'],
        ['# only a comment\n', 'is empty'],
    ])('refuses %j naming %s', ([text, expected]) =>
        Effect.gen(function* () {
            const reason = yield* reasonOf(text)

            expect(reason.startsWith(`${CONFIG_PATH}: `)).toBe(true)
            expect(reason).toContain(expected)
        }),
    )
})

describe('loadConfig', () => {
    it.effect('uses built-in defaults without a config file', (context) =>
        Effect.gen(function* () {
            const { repository, base } = repositoryFixture(context)

            expect(yield* loadConfig(repository, base)).toEqual(EMPTY_CONFIG)
        }),
    )

    it.effect('reads the file at the base commit, not the worktree', (context) =>
        Effect.gen(function* () {
            const { repository, base } = configured(context, 'version: 1\nbuild:\n  maxRepairs: 1\n')
            write(repository, CONFIG_PATH, 'version: 1\nbuild:\n  maxRepairs: 7\n')

            expect(yield* loadConfig(repository, base)).toEqual({ version: 1, build: { maxRepairs: 1 } })
        }),
    )

    it.effect('refuses a symlinked config file', (context) =>
        Effect.gen(function* () {
            const { repository, git } = repositoryFixture(context)
            write(repository, 'elsewhere.yaml', 'version: 1\n')
            mkdirSync(join(repository, '.loopfab'))
            symlinkSync('../elsewhere.yaml', join(repository, CONFIG_PATH))
            git('add', '.')
            git('commit', '-m', 'link')

            const refused = yield* Effect.flip(loadConfig(repository, git('rev-parse', 'HEAD')))

            expect(refused.reason).toBe(`${CONFIG_PATH}: must be a regular file`)
        }),
    )

    it.effect('refuses an oversized config file', (context) =>
        Effect.gen(function* () {
            const { repository, base } = configured(context, `version: 1\n#${'x'.repeat(MAX_CONFIG_BYTES)}\n`)
            const refused = yield* Effect.flip(loadConfig(repository, base))

            expect(refused.reason).toBe(`${CONFIG_PATH}: is larger than ${MAX_CONFIG_BYTES} bytes`)
        }),
    )
})

const withChanges = (changes: string) =>
    Effect.runSync(decodeConfig(`${DEPENDENCIES(`  changes: ${changes}\n${FETCH}`)}build:\n  protected: [nx.json]\n`))

describe('commitMessage', () => {
    it('keeps the default messages without a commits section', () => {
        expect(commitMessage(EMPTY_CONFIG, 'spec', 'fix-widget')).toBe('loopfab spec: fix-widget')
        expect(commitMessage(EMPTY_CONFIG, 'build', 'fix-widget')).toBe('loopfab: fix-widget')
        expect(commitMessage(EMPTY_CONFIG, 'tests', 'fix-widget')).toBe('loopfab acceptance tests for fix-widget')
        expect(commitMessage(EMPTY_CONFIG, 'archive', 'fix-widget')).toBe('loopfab archive: fix-widget')
    })

    it.effect('fills the configured template with the work item ID', () =>
        Effect.gen(function* () {
            const config = yield* decodeConfig('version: 1\ncommits:\n  build: "chore(loopfab): build {id}"\n')

            expect(commitMessage(config, 'build', 'fix-widget')).toBe('chore(loopfab): build fix-widget')
            expect(commitMessage(config, 'archive', 'fix-widget')).toBe('loopfab archive: fix-widget')
        }),
    )
})

describe('pathRulesOf', () => {
    it('protects the key globs under deny', () => {
        expect(pathRulesOf(withChanges('deny'))).toEqual({
            protected: ['nx.json', ...AGENT_SKILLS, 'Cargo.lock'],
            dependencyKey: [],
        })
    })

    it.each(['approve', 'allow'])('reports the key globs under %s', (changes) => {
        expect(pathRulesOf(withChanges(changes))).toEqual({
            protected: ['nx.json', ...AGENT_SKILLS],
            dependencyKey: ['Cargo.lock'],
        })
    })

    it('protects only the skill folders by default', () => {
        expect(pathRulesOf(EMPTY_CONFIG)).toEqual({ protected: AGENT_SKILLS, dependencyKey: [] })
    })
})

describe('settings', () => {
    it.effect.each([
        [
            '  agentNetwork: true\n',
            [
                { host: 'api.example', port: 443 },
                { host: 'index.crates.io', port: 443 },
            ],
        ],
        ['', [{ host: 'api.example', port: 443 }]],
    ] as const)('passes the dependency settings and agent egress (%j)', ([agentNetwork, allow], context) =>
        Effect.gen(function* () {
            const { request } = configured(
                context,
                DEPENDENCIES(
                    `${agentNetwork}  fetch:\n    command: cargo fetch\n    allow: [index.crates.io:443]\n    timeoutSeconds: 30\n    cpus: 2\n`,
                ),
            )
            const fake = buildFake(published)

            yield* runIssue(request, fake.build)

            expect(fake.inputs[0]?.agentVm.allow).toEqual(allow)
            expect(Option.getOrUndefined(fake.inputs[0]?.dependencies ?? Option.none())).toMatchObject({
                settings: {
                    key: ['Cargo.lock'],
                    cache: ['/root/.cargo'],
                    fetch: {
                        command: 'cargo fetch',
                        allow: [{ host: 'index.crates.io', port: 443 }],
                        timeoutMs: 30_000,
                        resources: { cpus: 2 },
                    },
                },
            })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('fills unset flags from the config', (context) =>
        Effect.gen(function* () {
            const { request } = configured(context, FULL)
            const fake = buildFake(published)

            yield* runIssue(
                {
                    ...request,
                    model: Option.none(),
                    agentImage: Option.none(),
                    agentTimeoutSeconds: Option.none(),
                    check: { command: Option.none(), timeoutSeconds: Option.none() },
                    maxRepairs: Option.none(),
                },
                fake.build,
            )

            expect(fake.inputs[0]).toMatchObject({
                agentVm: { image: 'image-config', cpus: 2, memoryMib: 4096 },
                checkImage: 'check-config',
                check: { command: 'pnpm check', timeoutMs: 900_000, resources: { cpus: 4, memoryMib: 8192 } },
                maxRepairs: 1,
            })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('prefers flags over the config', (context) =>
        Effect.gen(function* () {
            const { request } = configured(context, FULL)
            const fake = buildFake(published)

            yield* runIssue(
                { ...request, checkImage: Option.some('check-flag'), maxRepairs: Option.some(0) },
                fake.build,
            )

            expect(fake.inputs[0]).toMatchObject({
                agentVm: { image: IMAGE },
                checkImage: 'check-flag',
                check: { command: 'node --test', timeoutMs: 1000 },
                maxRepairs: 0,
            })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('uses built-in defaults when neither sets a value', (context) =>
        Effect.gen(function* () {
            const { request } = repositoryFixture(context)
            const fake = buildFake(published)

            yield* runIssue(
                {
                    ...request,
                    check: { command: Option.some('node --test'), timeoutSeconds: Option.none() },
                    maxRepairs: Option.none(),
                },
                fake.build,
            )

            expect(fake.inputs[0]).toMatchObject({
                checkImage: IMAGE,
                check: { timeoutMs: 600_000, resources: {} },
                maxRepairs: 2,
            })
            expect(fake.inputs[0]?.agentVm).not.toHaveProperty('cpus')
            expect(fake.inputs[0]?.agentVm).not.toHaveProperty('memoryMib')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect.each([
        [
            'model',
            { model: Option.none() },
            'set the model with --model, LOOPFAB_MODEL, build.agent.model or agent.model in .loopfab/config.yaml',
        ],
        [
            'agent image',
            { agentImage: Option.none() },
            'set the agent image with --agent-image, LOOPFAB_AGENT_IMAGE, build.agent.image or agent.image in .loopfab/config.yaml',
        ],
        [
            'check command',
            { check: { command: Option.none(), timeoutSeconds: Option.none() } },
            'set the check command with --check or build.check.command in .loopfab/config.yaml',
        ],
    ] as const)('refuses a run without a %s', ([, missing, reason], context) =>
        Effect.gen(function* () {
            const { request } = repositoryFixture(context)
            const fake = buildFake(published)
            const refused = yield* Effect.flip(runIssue({ ...request, ...missing }, fake.build))

            expect(refused).toMatchObject({ _tag: 'Refused', reason })
            expect(fake.inputs).toHaveLength(0)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses an invalid config before the build starts', (context) =>
        Effect.gen(function* () {
            const { request } = configured(context, 'version: 1\nroutes: {}\n')
            const fake = buildFake(published)
            const refused = yield* Effect.flip(runIssue(request, fake.build))

            expect(refused.reason).toContain('routes')
            expect(fake.inputs).toHaveLength(0)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('reads the config of a resumed run at its recorded base', (context) =>
        Effect.gen(function* () {
            const { git, repository, request } = configured(context, 'version: 1\nbuild:\n  maxRepairs: 1\n')
            const unset = { ...request, maxRepairs: Option.none() }
            yield* runIssue(unset, quota)
            write(repository, CONFIG_PATH, 'version: 1\nbuild:\n  maxRepairs: 0\n')
            git('commit', '-am', 'change config')
            const fake = buildFake(published)

            yield* runIssue(unset, fake.build)

            expect(fake.inputs[0]?.maxRepairs).toBe(1)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('fills the spec settings from the config', (context) =>
        Effect.gen(function* () {
            const { request } = configured(context, FULL)
            const inputs: Parameters<SpecStation>[0][] = []
            const station: SpecStation = (input) =>
                Effect.sync(() => {
                    inputs.push(input)

                    return {
                        _tag: 'no-changes',
                        id: input.workItem.id,
                        base: input.base,
                        checks: [],
                        candidates: [],
                        reviews: [],
                        finalReview: input.finalReview ?? false,
                        reviewCandidate: undefined,
                        reviewStages: [],
                    } as const
                })
            const { check: _check, maxRepairs: _maxRepairs, ...agent } = request

            yield* specIssue(
                {
                    ...agent,
                    checkImage: Option.none(),
                    checkTimeoutSeconds: Option.none(),
                    maxRepairs: Option.none(),
                    maxQuestionRounds: Option.none(),
                    answers: Option.none(),
                },
                station,
            )

            expect(inputs[0]).toMatchObject({
                agentVm: { cpus: 2, memoryMib: 4096 },
                checkImage: IMAGE,
                checkTimeoutMs: 60_000,
                maxRepairs: 0,
                maxQuestionRounds: 5,
            })
        }).pipe(Effect.provide(sandbox)),
    )
})
