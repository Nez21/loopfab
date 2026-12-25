import { createHash } from 'node:crypto'

import { Effect, Option, Schema } from 'effect'
import { stringify } from 'yaml'

import {
    decodeUtf8,
    listBaseFiles,
    parseYaml,
    readBaseFile,
    readFrontmatter,
    refusePath,
    yamlValue,
} from './base-files.ts'
import type { BaseFile } from './base-files.ts'
import { Text, describeIssues } from './config-fields.ts'
import { CONFIG_PATH, decodeConfig, workflowsOf } from './config.ts'
import type { RepositoryConfig } from './config.ts'
import { Refused } from './errors.ts'
import { loadInstructions } from './instructions.ts'
import { checkSpecProject, checkSubmodules, repositoryOf, resolveBase } from './preflight.ts'
import type { ScoreRequest } from './request.ts'
import { SCORERS_FOLDER, loadScorers } from './scorers.ts'
import { checkSettings, scoreSettings } from './settings.ts'
import { loadSkills } from './skills.ts'
import { hasCommit, matchingFiles } from './trial-repository.ts'
import type { LoopfabFile } from './trial-repository.ts'
import { workflowSettings } from './workflow-run.ts'
import type { WorkflowRequest } from './workflow-run.ts'
import { kindOf } from './workflow.ts'

const BENCHMARKS_FOLDER = '.loopfab/benchmarks'
const MAX_FILE_BYTES = 64 * 1024
const MAX_TASKS = 50
const MAX_CONFIGURATIONS = 10
const MAX_TRIALS = 20
const MAX_NAME = 64
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const CommitId = Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/))

const SuiteFields = Schema.Struct({
    workflow: Text,
    configurations: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Unknown)),
    trials: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_TRIALS }))),
    maxTokens: Schema.Int.check(Schema.isGreaterThan(0)),
    scorers: Schema.optionalKey(Schema.Array(Text)),
})

const TaskFields = Schema.Struct({
    base: CommitId,
    check: Schema.Struct({
        command: Text,
        files: Schema.optionalKey(
            Schema.Struct({ from: CommitId, paths: Schema.Array(Text).check(Schema.isMinLength(1)) }),
        ),
    }),
})

export interface BenchmarkTask {
    readonly name: string
    readonly path: string
    readonly object: string
    readonly issue: string
    readonly base: string
    readonly check: (typeof TaskFields.Type)['check']
}

export interface BenchmarkVariant {
    readonly name: string
    readonly files: readonly LoopfabFile[]
}

export interface Benchmark {
    readonly repository: string
    readonly suite: string
    readonly workflow: string
    readonly trials: number
    readonly maxTokens: number
    readonly scorers: readonly string[]
    readonly tasks: readonly BenchmarkTask[]
    readonly configurations: readonly BenchmarkVariant[]
    readonly config: RepositoryConfig
    readonly plainFiles: readonly LoopfabFile[]
    readonly versionOf: (task: BenchmarkTask, variant: BenchmarkVariant) => string
}

export const trialWorkflowRequest = (cwd: string, workflow: string, issue: string): WorkflowRequest => ({
    cwd,
    workflow,
    issue,
    baseUrl: '',
    key: Option.none(),
    model: Option.none(),
    agentImage: Option.none(),
    checkImage: Option.none(),
    agentTimeoutSeconds: Option.none(),
    dns: Option.none(),
    dnsAllowPrivate: false,
    check: { command: Option.none(), timeoutSeconds: Option.none() },
    acceptance: Option.none(),
    answers: Option.none(),
})

export const trialScoreRequest = (
    cwd: string,
    id: string,
    issue: string,
    scorers: readonly string[],
): ScoreRequest => ({
    cwd,
    id,
    baseUrl: '',
    key: Option.none(),
    model: Option.none(),
    agentImage: Option.none(),
    agentTimeoutSeconds: Option.none(),
    dns: Option.none(),
    dnsAllowPrivate: false,
    scorers,
    issue: Option.some(issue),
})

const checkName = (path: string, what: string, name: string) =>
    name.length <= MAX_NAME && NAME.test(name)
        ? Effect.void
        : refusePath(
              path,
              `${what} name ${name} must be lowercase letters, digits and single hyphens, at most ${MAX_NAME} characters`,
          )

const readText = Effect.fnUntraced(function* (repository: string, file: BaseFile) {
    return file.size > MAX_FILE_BYTES
        ? yield* refusePath(file.path, `is larger than ${MAX_FILE_BYTES} bytes`)
        : yield* decodeUtf8(file.path, yield* readBaseFile(repository, file))
})

const decodeFields = <Fields, Encoded>(schema: Schema.Codec<Fields, Encoded>, path: string, value: unknown) =>
    Schema.decodeUnknownEffect(schema, { onExcessProperty: 'error', errors: 'all' })(value).pipe(
        Effect.mapError((error) => new Refused({ reason: `${path}: ${describeIssues(error.issue)}` })),
    )

const readSuite = Effect.fnUntraced(function* (repository: string, file: BaseFile) {
    const { path } = file
    const document = yield* parseYaml(path, yield* readText(repository, file))
    const fields = yield* decodeFields(SuiteFields, path, yield* yamlValue(path, document))
    const names = Object.keys(fields.configurations)

    if (names.length === 0 || names.length > MAX_CONFIGURATIONS) {
        return yield* refusePath(path, `configurations: needs 1 to ${MAX_CONFIGURATIONS} names`)
    }

    yield* Effect.forEach(names, (name) => checkName(path, 'configuration', name), { discard: true })

    return fields
})

const readTask = Effect.fnUntraced(function* (repository: string, folder: string, file: BaseFile) {
    const { path, object } = file
    const name = path.slice(`${folder}/tasks/`.length, -'.md'.length)

    if (!path.startsWith(`${folder}/tasks/`) || !path.endsWith('.md') || name.includes('/')) {
        return yield* refusePath(path, `is not part of a suite; use suite.yaml and tasks/<task>.md`)
    }

    yield* checkName(path, 'task', name)
    const { document, body } = yield* readFrontmatter(path, yield* readText(repository, file))
    const { base, check } = yield* decodeFields(TaskFields, path, yield* yamlValue(path, document))

    if (body.trim() === '') {
        return yield* refusePath(path, 'the issue is blank')
    }

    for (const commit of [base, ...(check.files === undefined ? [] : [check.files.from])]) {
        if (!(yield* hasCommit(repository, commit))) {
            return yield* refusePath(path, `commit ${commit} is missing`)
        }
    }

    if (check.files !== undefined) {
        const matching = yield* matchingFiles(repository, check.files).pipe(
            Effect.mapError(({ reason }) => new Refused({ reason: `${path}: ${reason}` })),
        )

        if (matching.length === 0) {
            return yield* refusePath(path, `check.files.paths matches no file of ${check.files.from}`)
        }
    }

    return { name, path, object, issue: body, base, check } satisfies BenchmarkTask
})

const isMap = (value: unknown): value is Readonly<Record<string, unknown>> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const merge = (current: unknown, change: unknown): unknown =>
    isMap(current) && isMap(change)
        ? {
              ...current,
              ...Object.fromEntries(Object.entries(change).map(([key, value]) => [key, merge(current[key], value)])),
          }
        : change

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

const inFolder = (folder: string) => (file: { readonly path: string }) => file.path.startsWith(`${folder}/`)

export const loadBenchmark = Effect.fn('cli.bench.load')(function* (cwd: string, suite: string) {
    const repository = yield* repositoryOf(cwd)
    const head = yield* resolveBase(repository, Option.none(), suite)
    const folder = `${BENCHMARKS_FOLDER}/${suite}`
    yield* checkName(BENCHMARKS_FOLDER, 'suite', suite)
    const all = yield* listBaseFiles(repository, head, '.loopfab')
    const suiteFiles = all.filter(inFolder(folder))
    const suiteFile = suiteFiles.find(({ path }) => path === `${folder}/suite.yaml`)

    if (suiteFile === undefined) {
        return yield* refusePath(`${folder}/suite.yaml`, 'is not in the commit at HEAD')
    }

    const fields = yield* readSuite(repository, suiteFile)
    const taskFiles = suiteFiles.filter((file) => file !== suiteFile)

    if (taskFiles.length === 0 || taskFiles.length > MAX_TASKS) {
        return yield* refusePath(`${folder}/tasks`, `needs 1 to ${MAX_TASKS} tasks`)
    }

    const tasks = yield* Effect.forEach(taskFiles, (file) => readTask(repository, folder, file))
    const kept = all.filter((file) => !inFolder(BENCHMARKS_FOLDER)(file))
    const plainFiles = yield* Effect.forEach(kept, (file) =>
        Effect.map(readBaseFile(repository, file), (contents): LoopfabFile => ({
            path: file.path,
            contents,
            isExecutable: file.isExecutable,
        })),
    )
    const agentFiles = plainFiles.filter((file) => !inFolder(SCORERS_FOLDER)(file) && file.path !== CONFIG_PATH)
    const configFile = plainFiles.find(({ path }) => path === CONFIG_PATH)
    const configText = configFile === undefined ? 'version: 1\n' : yield* decodeUtf8(CONFIG_PATH, configFile.contents)
    const config = yield* decodeConfig(configText)
    const rawConfig = yield* yamlValue(CONFIG_PATH, yield* parseYaml(CONFIG_PATH, configText))
    const instructions = yield* loadInstructions(repository, head)
    const skills = yield* loadSkills(repository, head)
    const scorers = yield* loadScorers(repository, head)
    const names = [...new Set(fields.scorers)]
    const unknown = names.find((name) => scorers.every((scorer) => scorer.name !== name))

    if (unknown !== undefined) {
        return yield* refusePath(suiteFile.path, `scorers: no scorer named ${unknown} in ${SCORERS_FOLDER}`)
    }

    const judge =
        names.length === 0 ? undefined : yield* scoreSettings(trialScoreRequest(cwd, suite, '', names), config)
    const checks = yield* checkSettings('', config)

    const configure = Effect.fnUntraced(function* (name: string, change: unknown) {
        const text = stringify(merge(rawConfig, change))
        const usesSpec = yield* Effect.gen(function* () {
            const changed = yield* decodeConfig(text)
            const workflow = workflowsOf(changed)[fields.workflow]

            if (workflow === undefined) {
                return yield* new Refused({ reason: `unknown workflow ${fields.workflow}` })
            }

            yield* workflowSettings(
                trialWorkflowRequest(cwd, fields.workflow, ''),
                { config: changed, instructions, skills },
                workflow,
                suite,
            )

            return Object.values(workflow.steps).some((step) => kindOf(step) === 'spec')
        }).pipe(
            Effect.mapError(
                ({ reason }) =>
                    new Refused({
                        reason: `${suiteFile.path}: configuration ${name}: ${reason.replace(`${CONFIG_PATH}: `, '')}`,
                    }),
            ),
        )
        const files = [...agentFiles, { path: CONFIG_PATH, contents: Buffer.from(text), isExecutable: false }]

        return { name, usesSpec, files }
    })
    const configurations = yield* Effect.forEach(Object.entries(fields.configurations), ([name, change]) =>
        configure(name, change),
    )
    const usesSpec = configurations.some((variant) => variant.usesSpec)

    for (const { path, base } of tasks) {
        yield* checkSubmodules(repository, base).pipe(
            Effect.andThen(usesSpec ? checkSpecProject(repository, base) : Effect.void),
            Effect.mapError(({ reason }) => new Refused({ reason: `${path}: ${reason}` })),
        )
    }

    const shared = digest([
        fields.workflow,
        scorers.filter(({ name }) => names.includes(name)).map(({ name, object }) => [name, object]),
        judge,
        checks,
    ])
    const contentsOf = new Map(
        configurations.map(({ name, files }) => [
            name,
            digest(files.map((file) => [file.path, file.isExecutable, Buffer.from(file.contents).toString('base64')])),
        ]),
    )

    return {
        repository,
        suite,
        workflow: fields.workflow,
        trials: fields.trials ?? 1,
        maxTokens: fields.maxTokens,
        scorers: names,
        tasks,
        configurations,
        config,
        plainFiles,
        versionOf: (task, variant) => digest([shared, task.object, contentsOf.get(variant.name)]),
    } satisfies Benchmark
})
