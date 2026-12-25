import { EFFORT_MODES, SEVERITIES } from '@loopfab/review'
import { Effect, Option, Schema, SchemaIssue } from 'effect'
import { parseDocument } from 'yaml'

import { Refused } from './errors.ts'
import { git } from './git.ts'
import { agentSkillPaths, pathGroupProblems, resolvePaths } from './paths.ts'
import { noteRun } from './telemetry.ts'
import {
    BUILT_IN_WORKFLOWS,
    ConfiguredWorkflows,
    Workflows,
    resolveGatePaths,
    resolveWorkflows,
    workflowProblems,
} from './workflow.ts'
import type { Workflow } from './workflow.ts'

export const CONFIG_PATH = '.loopfab/config.yaml'
export const MAX_CONFIG_BYTES = 64 * 1024

export const Seconds = Schema.Int.check(Schema.isGreaterThan(0))
export const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const Text = Schema.String.check(Schema.isMinLength(1))
const Positive = Schema.Int.check(Schema.isGreaterThan(0))
const VmSize = {
    cpus: Schema.optionalKey(Positive),
    memoryMib: Schema.optionalKey(Positive),
}

const HostPort = Schema.String.check(
    Schema.isPattern(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*:([1-9]\d{0,4})$/),
)

const AgentConfig = Schema.Struct({
    model: Schema.optionalKey(Text),
    image: Schema.optionalKey(Text),
    timeoutSeconds: Schema.optionalKey(Seconds),
    allow: Schema.optionalKey(Schema.Array(HostPort)),
    ...VmSize,
})

const SpecConfig = Schema.Struct({
    agent: Schema.optionalKey(AgentConfig),
    check: Schema.optionalKey(
        Schema.Struct({
            timeoutSeconds: Schema.optionalKey(Seconds),
            image: Schema.optionalKey(Text),
        }),
    ),
    maxRepairs: Schema.optionalKey(Count),
    maxQuestionRounds: Schema.optionalKey(Count),
})

const BuildConfig = Schema.Struct({
    agent: Schema.optionalKey(AgentConfig),
    protected: Schema.optionalKey(Schema.Array(Text)),
    check: Schema.optionalKey(
        Schema.Struct({
            command: Schema.optionalKey(Text),
            timeoutSeconds: Schema.optionalKey(Seconds),
            image: Schema.optionalKey(Text),
            ...VmSize,
        }),
    ),
    maxRepairs: Schema.optionalKey(Count),
})

const ReviewConfig = Schema.Struct({
    agent: Schema.optionalKey(AgentConfig),
    include: Schema.optionalKey(Schema.Array(Text)),
    exclude: Schema.optionalKey(Schema.Array(Text)),
    maxFileLines: Schema.optionalKey(Seconds),
    rounds: Schema.optionalKey(Seconds),
    effort: Schema.optionalKey(Schema.Literals(EFFORT_MODES)),
    fixSeverity: Schema.optionalKey(Schema.Literals(SEVERITIES)),
    sensitive: Schema.optionalKey(Schema.Array(Text)),
})

const VerifyConfig = Schema.Struct({
    agent: Schema.optionalKey(AgentConfig),
    acceptance: Schema.optionalKey(
        Schema.Struct({
            command: Schema.optionalKey(Text),
            paths: Schema.optionalKey(Schema.Array(Text)),
            timeoutSeconds: Schema.optionalKey(Seconds),
            image: Schema.optionalKey(Text),
            ...VmSize,
        }),
    ),
    maxRepairs: Schema.optionalKey(Count),
})

const DEPENDENCY_CHANGES = ['deny', 'approve', 'allow'] as const
export type DependencyChanges = (typeof DEPENDENCY_CHANGES)[number]

const GuestFolder = Schema.String.check(Schema.isPattern(/^\/(?!.*(?:^|\/)\.\.?(?:\/|$))./))
const CommitTemplate = Schema.String.check(Schema.isPattern(/^[^\n]*\{id\}[^\n]*$/))
const CommitsConfig = Schema.Struct({
    spec: Schema.optionalKey(CommitTemplate),
    build: Schema.optionalKey(CommitTemplate),
    tests: Schema.optionalKey(CommitTemplate),
    archive: Schema.optionalKey(CommitTemplate),
})
const DependenciesConfig = Schema.Struct({
    key: Schema.Array(Text).check(Schema.isMinLength(1)),
    cache: Schema.Array(GuestFolder).check(Schema.isMinLength(1)),
    fetch: Schema.Struct({
        command: Text,
        allow: Schema.Array(HostPort).check(Schema.isMinLength(1)),
        timeoutSeconds: Schema.optionalKey(Seconds),
        ...VmSize,
    }),
    changes: Schema.optionalKey(Schema.Literals(DEPENDENCY_CHANGES)),
    agentNetwork: Schema.optionalKey(Schema.Boolean),
})

export const RepositoryConfig = Schema.Struct({
    version: Schema.Literal(1),
    paths: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(Text))),
    agent: Schema.optionalKey(AgentConfig),
    spec: Schema.optionalKey(SpecConfig),
    build: Schema.optionalKey(BuildConfig),
    review: Schema.optionalKey(ReviewConfig),
    verify: Schema.optionalKey(VerifyConfig),
    dependencies: Schema.optionalKey(DependenciesConfig),
    commits: Schema.optionalKey(CommitsConfig),
    workflows: Schema.optionalKey(Workflows),
})

export type RepositoryConfig = typeof RepositoryConfig.Type

// The file may declare workflows that extend a built-in and name path groups; decodeConfig resolves both.
const ConfigFile = Schema.Struct({ ...RepositoryConfig.fields, workflows: Schema.optionalKey(ConfiguredWorkflows) })

export const EMPTY_CONFIG: RepositoryConfig = { version: 1 }

export const refuse = (reason: string) => Effect.fail(new Refused({ reason: `${CONFIG_PATH}: ${reason}` }))

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()

const describeIssue = (issue: { readonly message: string; readonly path?: readonly unknown[] }) => {
    const path = (issue.path ?? []).map((segment) =>
        String(typeof segment === 'object' && segment !== null && 'key' in segment ? segment.key : segment),
    )

    return path.length === 0 ? issue.message : `${path.join('.')}: ${issue.message}`
}

const parseYaml = (text: string) => {
    const document = parseDocument(text, { uniqueKeys: true, merge: false, schema: 'core', prettyErrors: true })
    const [error] = document.errors

    if (error !== undefined) {
        return refuse((error.message.split('\n', 1)[0] ?? '').replace(/:$/, ''))
    }

    return Effect.try({
        try: (): unknown => document.toJS({ maxAliasCount: 0 }),
        catch: () => new Refused({ reason: `${CONFIG_PATH}: aliases are not allowed` }),
    })
}

export const decodeConfig = Effect.fnUntraced(function* (text: string) {
    const value = yield* parseYaml(text)

    if (value === null) {
        return yield* refuse('is empty')
    }

    const file = yield* Schema.decodeUnknownEffect(ConfigFile, { onExcessProperty: 'error', errors: 'all' })(
        value,
    ).pipe(
        Effect.mapError(
            (error) =>
                new Refused({
                    reason: `${CONFIG_PATH}: ${formatIssues(error.issue).issues.map(describeIssue).join('; ')}`,
                }),
        ),
    )
    const { workflows: declared, build, ...rest } = file
    const guarded = resolvePaths('build.protected', build?.protected ?? [], file.paths)
    const resolved = resolveWorkflows(declared ?? {})
    const gated = resolveGatePaths(resolved.workflows, file.paths)
    const problems = [
        ...pathGroupProblems(file.paths ?? {}),
        ...guarded.problems,
        ...resolved.problems,
        ...gated.problems,
        ...workflowProblems(gated.workflows),
    ]

    if (problems.length > 0) {
        return yield* refuse(problems.join('; '))
    }

    const config: RepositoryConfig = {
        ...rest,
        ...(build !== undefined && {
            build: { ...build, ...(build.protected !== undefined && { protected: guarded.paths }) },
        }),
        ...(declared !== undefined && { workflows: gated.workflows }),
    }

    return config
})

export const dependencyChangesOf = (config: RepositoryConfig): DependencyChanges =>
    config.dependencies?.changes ?? 'approve'

export const hasAgentNetwork = (config: RepositoryConfig): boolean => config.dependencies?.agentNetwork ?? false

const DEFAULT_COMMITS = {
    spec: 'loopfab spec: {id}',
    build: 'loopfab: {id}',
    tests: 'loopfab acceptance tests for {id}',
    archive: 'loopfab archive: {id}',
} as const

export const commitMessage = (config: RepositoryConfig, kind: keyof typeof DEFAULT_COMMITS, id: string): string =>
    (config.commits?.[kind] ?? DEFAULT_COMMITS[kind]).replaceAll('{id}', () => id)

export const protectedOf = (config: RepositoryConfig): readonly string[] => [
    ...new Set([...(config.build?.protected ?? []), ...agentSkillPaths(config.paths)]),
]

export const workflowsOf = (config: RepositoryConfig): Readonly<Record<string, Workflow>> => ({
    ...BUILT_IN_WORKFLOWS,
    ...config.workflows,
})

const ENTRY = /^(\d{6}) (\w+) ([0-9a-f]+) +(\d+|-)\t/

export const loadConfig = Effect.fnUntraced(function* (repository: string, base: string) {
    const listed = yield* git(repository, ['ls-tree', '-l', '-z', base, '--', CONFIG_PATH])

    if (listed.code !== 0) {
        return yield* refuse(`cannot read it from ${base}`)
    }

    if (listed.stdout === '') {
        // The stored entry tells a missing config (null) apart from an unknown one (no key).
        // oxlint-disable-next-line unicorn/no-null
        yield* noteRun({ repository, base, configDigest: null })

        return EMPTY_CONFIG
    }

    const [, mode = '', type = '', object = '', size = ''] = ENTRY.exec(listed.stdout) ?? []

    if (type !== 'blob' || !['100644', '100755'].includes(mode)) {
        return yield* refuse('must be a regular file')
    }

    if (Number(size) > MAX_CONFIG_BYTES) {
        return yield* refuse(`is larger than ${MAX_CONFIG_BYTES} bytes`)
    }

    const blob = yield* git(repository, ['cat-file', 'blob', object])

    if (blob.code !== 0) {
        return yield* refuse(`cannot read it from ${base}`)
    }

    const config = yield* decodeConfig(blob.stdout)
    yield* noteRun({ repository, base, configDigest: object })

    return config
})

export const required = <A>(sources: readonly Option.Option<A>[], reason: string) =>
    Option.match(Option.firstSomeOf(sources), {
        onNone: () => Effect.fail(new Refused({ reason })),
        onSome: (value) => Effect.succeed(value),
    })
