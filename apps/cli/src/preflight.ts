import { readFile, realpath, stat } from 'node:fs/promises'
import { isIP } from 'node:net'
import { basename, relative, resolve } from 'node:path'

import { issueDigest } from '@loopfab/build'
import type { FixedDirectory } from '@loopfab/build'
import { Spec, WorkItemId, decodeWorkItem } from '@loopfab/contracts'
import type { WorkItem } from '@loopfab/contracts'
import { Sandbox } from '@loopfab/sandbox'
import { isOpenSpecProject } from '@loopfab/spec-egm-openspec'
import { makeGitRunState } from '@loopfab/state-gitref'
import { Effect, Option, Schema } from 'effect'
import type { Redacted } from 'effect'

import { loadConfig } from './config.ts'
import type { RepositoryConfig } from './config.ts'
import { Refused, withRefusalWorkItem } from './errors.ts'
import { feedbackNamespace, lastRound, withFeedback } from './feedback.ts'
import { git } from './git.ts'
import { loadInstructions } from './instructions.ts'
import type { StageInstructions } from './instructions.ts'
import { API_KEY_ENV } from './request.ts'
import type { AgentRequest, HostRequest } from './request.ts'
import { loadSkills } from './skills.ts'
import type { StageSkills } from './skills.ts'
import { branchOf, runReferenceOf } from './stage.ts'
import type { Recorded, Stage } from './stage.ts'

export interface Prepared {
    readonly repository: string
    readonly base: string
    readonly recorded: Option.Option<Recorded>
    readonly workItem: WorkItem
    readonly fixed: Option.Option<FixedDirectory>
    readonly author: { readonly name: string; readonly email: string }
    readonly key: Redacted.Redacted<string>
    readonly endpoint: URL
    readonly config: RepositoryConfig
    readonly instructions: StageInstructions
    readonly skills: StageSkills
}

export const refuse = (reason: string) => Effect.fail(new Refused({ reason }))

const readIssue = (path: string) =>
    Effect.tryPromise({
        try: () => readFile(path, 'utf8'),
        catch: () => new Refused({ reason: `cannot read issue file ${path}` }),
    })

export const readIssueFile = Effect.fnUntraced(function* (path: string) {
    const markdown = yield* readIssue(path)

    return yield* decodeWorkItem(basename(path), markdown).pipe(
        Effect.mapError((error) => new Refused({ reason: `issue file: ${error.reason}` })),
    )
})

const readSource = Effect.fnUntraced(function* (path: string, stage: Stage) {
    const info = yield* Effect.tryPromise({
        try: () => stat(path),
        catch: () => new Refused({ reason: `cannot read ${path}` }),
    })

    if (!info.isDirectory()) {
        return { workItem: yield* readIssueFile(path), fixed: Option.none<FixedDirectory>() }
    }

    if (stage.name !== 'build') {
        return yield* refuse(`loopfab ${stage.name} takes an issue file, not a directory`)
    }

    const id = yield* Schema.decodeUnknownEffect(WorkItemId)(basename(path)).pipe(
        Effect.mapError(() => new Refused({ reason: `the change folder name ${basename(path)} is not a valid ID` })),
    )
    const spec = yield* Spec
    const implementation = spec.implementation(id)

    return {
        workItem: { id, body: implementation.prompt },
        fixed: Option.some({ directory: implementation.directory, editable: implementation.editable }),
    }
})

const checkChangeFolder = Effect.fnUntraced(function* (
    repository: string,
    path: string,
    base: string,
    fixed: Option.Option<FixedDirectory>,
) {
    if (Option.isNone(fixed)) {
        return
    }

    const { directory } = fixed.value
    const given = relative(
        yield* Effect.promise(() => realpath(repository)),
        yield* Effect.promise(() => realpath(path)),
    )

    if (given !== directory) {
        return yield* refuse(`a change folder must be ${directory}`)
    }

    const entry = yield* git(repository, ['ls-tree', '-z', base, '--', directory])

    if (entry.code !== 0 || !entry.stdout.startsWith('040000 tree ')) {
        return yield* refuse(`${directory} is not in the base commit ${base}`)
    }
})

const output = (cwd: string, args: readonly string[], reason: string) =>
    git(cwd, args).pipe(
        Effect.flatMap((result) => (result.code === 0 ? Effect.succeed(result.stdout.trim()) : refuse(reason))),
    )

const changedPaths = (status: string): string[] => {
    const fields = status.split('\0').filter((field) => field !== '')
    const paths: string[] = []

    for (let index = 0; index < fields.length; index++) {
        const field = fields[index] ?? ''
        paths.push(field.slice(3))

        if (field.startsWith('R') || field.startsWith('C')) {
            index++
        }
    }

    return paths
}

export const cleanWorktree = Effect.fnUntraced(function* (repository: string, issuePath: string) {
    const status = yield* git(repository, [
        'status',
        '--porcelain=v1',
        '-z',
        '--untracked-files=all',
        '--ignore-submodules=none',
    ])

    if (status.code !== 0) {
        return yield* refuse('cannot read the worktree status')
    }

    const issueInRepository = relative(
        yield* Effect.promise(() => realpath(repository)),
        yield* Effect.promise(() => realpath(issuePath)),
    )

    if (changedPaths(status.stdout).some((path) => path !== issueInRepository)) {
        return yield* refuse('the worktree has uncommitted changes')
    }
})

const endpointUrl = (value: string) => {
    const url = URL.parse(value)

    return url?.protocol === 'https:' && !url.username && !url.password ? Option.some(url) : Option.none()
}

export const checkHost = Effect.fnUntraced(function* (request: HostRequest) {
    const endpoint = endpointUrl(request.baseUrl)

    if (Option.isNone(endpoint)) {
        return yield* refuse('the base URL must use https and carry no credentials')
    }

    if (Option.isNone(request.key)) {
        return yield* refuse(`set ${API_KEY_ENV} to the API key`)
    }

    if (Option.isSome(request.dns) && isIP(request.dns.value) === 0) {
        return yield* refuse('the guest resolver (--dns or LOOPFAB_DNS) must be an IP address')
    }

    if (Option.isNone(request.dns) && request.dnsAllowPrivate) {
        return yield* refuse(
            '--dns-allow-private (or LOOPFAB_DNS_ALLOW_PRIVATE) needs a resolver from --dns or LOOPFAB_DNS',
        )
    }

    return { endpoint: endpoint.value, key: request.key.value }
})

export const repositoryOf = (cwd: string) =>
    output(cwd, ['rev-parse', '--show-toplevel'], 'not inside a Git repository')

export const resolveBase = (repository: string, recorded: Option.Option<string>, id: string) =>
    Option.match(recorded, {
        onNone: () =>
            output(repository, ['rev-parse', '--verify', '--end-of-options', 'HEAD^{commit}'], 'HEAD is not a commit'),
        onSome: (base) =>
            output(
                repository,
                ['rev-parse', '--verify', '--end-of-options', base + '^{commit}'],
                `the base ${base} of run ${id} is missing`,
            ),
    })

export const checkSubmodules = Effect.fnUntraced(function* (repository: string, base: string) {
    const tree = yield* output(repository, ['ls-tree', '-r', '-z', base], 'cannot list the HEAD tree')

    if (tree.split('\0').some((entry) => entry.startsWith('160000 '))) {
        return yield* refuse('HEAD has submodules')
    }
})

export const checkSpecProject = Effect.fnUntraced(function* (repository: string, base: string) {
    const files = yield* output(
        repository,
        ['ls-tree', '-r', '-z', '--name-only', '--full-tree', base, '--', 'openspec'],
        'cannot list the openspec folder of the base commit',
    )

    if (!isOpenSpecProject(files.split('\0'))) {
        return yield* refuse(
            `the base commit ${base} has no OpenSpec project, which the spec stage needs; run \`openspec init\` and commit openspec/`,
        )
    }
})

export const refuseExistingBranch = Effect.fnUntraced(function* (repository: string, branch: string) {
    const found = yield* git(repository, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])

    if (found.code === 0) {
        return yield* refuse(`branch ${branch} already exists`)
    }
})

export const authorOf = Effect.fnUntraced(function* (repository: string) {
    const name = yield* output(repository, ['config', 'user.name'], 'set git user.name and user.email')
    const email = yield* output(repository, ['config', 'user.email'], 'set git user.name and user.email')

    if (name === '' || email === '') {
        return yield* refuse('set git user.name and user.email')
    }

    return { name, email }
})

export const checkSandbox = Effect.gen(function* () {
    const sandbox = yield* Sandbox
    yield* sandbox.preflight.pipe(Effect.mapError((error) => new Refused({ reason: `host: ${error.reason}` })))
})

interface Round {
    readonly namespace: string
    readonly round: Option.Option<number>
    readonly recorded: Option.Option<Recorded>
}

const roundOf = Effect.fnUntraced(function* (
    repository: string,
    id: string,
    stage: Stage,
    feedback: Option.Option<string>,
) {
    if (Option.isNone(feedback)) {
        const recorded = yield* stage.load(id).pipe(
            Effect.provide(makeGitRunState(repository, stage.name)),
            Effect.mapError(
                (failure) => new Refused({ reason: `cannot read run ${id}: ${failure.detail ?? failure.operation}` }),
            ),
        )

        return { namespace: stage.name, round: Option.none(), recorded } satisfies Round
    }

    const last = yield* lastRound(repository, id)
    const round = Option.match(last, {
        onNone: () => ({ round: 1, recorded: Option.none<Recorded>() }),
        onSome: (found) =>
            found.recorded.status === 'finished'
                ? { round: found.round + 1, recorded: Option.none<Recorded>() }
                : { round: found.round, recorded: Option.some(found.recorded) },
    })

    return { namespace: feedbackNamespace(round.round), round: Option.some(round.round), recorded: round.recorded }
})

const publishedBuild = (repository: string, id: string) => {
    const branch = branchOf('build', id)

    return output(
        repository,
        ['rev-parse', '--verify', '--end-of-options', 'refs/heads/' + branch + '^{commit}'],
        `nothing to build feedback on: ${branch} does not exist`,
    )
}

export const preflight = Effect.fn('cli.preflight')(function* (
    request: AgentRequest,
    stage: Stage,
    feedback: Option.Option<string> = Option.none(),
) {
    const { endpoint, key } = yield* checkHost(request)
    const issuePath = resolve(request.cwd, request.issue)
    const source = yield* readSource(issuePath, stage)
    const fixed = source.fixed
    const workItem = Option.match(feedback, {
        onNone: () => source.workItem,
        onSome: (text) => ({ ...source.workItem, body: withFeedback(source.workItem.body, text) }),
    })

    const id = workItem.id

    return yield* Effect.gen(function* () {
        const repository = yield* repositoryOf(request.cwd)
        const { namespace, round, recorded } = yield* roundOf(repository, id, stage, feedback)

        if (Option.isSome(recorded)) {
            const run = recorded.value

            if (run.status === 'finished') {
                const outcome = Option.getOrElse(run.outcome, () => 'no outcome')

                return yield* refuse(
                    `run ${id} already finished (${outcome}); delete it with \`git update-ref -d ${runReferenceOf(stage.name, id)}\` to start over`,
                )
            }

            if (run.issue !== issueDigest(workItem.body)) {
                return yield* refuse(
                    Option.match(round, {
                        onNone: () => `the issue changed since run ${id} started`,
                        onSome: (value) =>
                            `the issue or feedback changed since feedback build ${value} of ${id} started`,
                    }),
                )
            }
        }

        const base =
            Option.isNone(recorded) && Option.isSome(feedback)
                ? yield* publishedBuild(repository, id)
                : yield* resolveBase(
                      repository,
                      Option.map(recorded, (run) => run.base),
                      id,
                  )
        yield* checkSubmodules(repository, base)
        const config = yield* loadConfig(repository, base)
        const instructions = yield* loadInstructions(repository, base)
        const skills = yield* loadSkills(repository, base)

        yield* checkChangeFolder(repository, issuePath, base, fixed)

        if (Option.isNone(recorded)) {
            if (stage.name === 'spec') {
                yield* checkSpecProject(repository, base)
            }

            yield* cleanWorktree(repository, issuePath)
        }

        if (Option.isNone(feedback)) {
            yield* refuseExistingBranch(repository, branchOf(stage.name, id))
        }

        const author = yield* authorOf(repository)
        yield* checkSandbox

        return {
            repository,
            base,
            recorded,
            workItem,
            fixed,
            author,
            key,
            endpoint,
            config,
            instructions,
            skills,
            namespace,
            round,
        } satisfies Prepared & Round
    }).pipe(withRefusalWorkItem(id))
})
