import { readFile, realpath, stat } from 'node:fs/promises'
import { isIP } from 'node:net'
import { basename, relative, resolve } from 'node:path'

import { issueDigest } from '@loopfab/build'
import type { FixedDirectory } from '@loopfab/build'
import { Spec, WorkItemId, decodeWorkItem } from '@loopfab/contracts'
import type { WorkItem } from '@loopfab/contracts'
import { Sandbox } from '@loopfab/sandbox'
import { makeGitRunState } from '@loopfab/state-gitref'
import { Effect, Option, Schema } from 'effect'
import type { Redacted } from 'effect'

import { loadConfig } from './config.ts'
import type { RepositoryConfig } from './config.ts'
import { Refused } from './errors.ts'
import { git } from './git.ts'
import { API_KEY_ENV } from './request.ts'
import type { AgentRequest } from './request.ts'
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
}

const refuse = (reason: string) => Effect.fail(new Refused({ reason }))

const readIssue = (path: string) =>
    Effect.tryPromise({
        try: () => readFile(path, 'utf8'),
        catch: () => new Refused({ reason: `cannot read issue file ${path}` }),
    })

const readSource = Effect.fnUntraced(function* (path: string, stage: Stage) {
    const info = yield* Effect.tryPromise({
        try: () => stat(path),
        catch: () => new Refused({ reason: `cannot read ${path}` }),
    })

    if (!info.isDirectory()) {
        const markdown = yield* readIssue(path)
        const workItem = yield* decodeWorkItem(basename(path), markdown).pipe(
            Effect.mapError((error) => new Refused({ reason: `issue file: ${error.reason}` })),
        )

        return { workItem, fixed: Option.none<FixedDirectory>() }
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

const cleanWorktree = Effect.fnUntraced(function* (repository: string, issuePath: string) {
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

export const preflight = Effect.fn('cli.preflight')(function* (request: AgentRequest, stage: Stage) {
    const endpoint = endpointUrl(request.baseUrl)

    if (Option.isNone(endpoint)) {
        return yield* refuse('the base URL must use https and carry no credentials')
    }

    if (Option.isNone(request.key)) {
        return yield* refuse(`set ${API_KEY_ENV} to the API key`)
    }

    if (Option.isSome(request.dns) && isIP(request.dns.value) === 0) {
        return yield* refuse('--dns must be an IP address')
    }

    if (Option.isNone(request.dns) && request.dnsAllowPrivate) {
        return yield* refuse('--dns-allow-private needs --dns')
    }

    const issuePath = resolve(request.cwd, request.issue)
    const { workItem, fixed } = yield* readSource(issuePath, stage)

    const repository = yield* output(request.cwd, ['rev-parse', '--show-toplevel'], 'not inside a Git repository')
    const id = workItem.id
    const recorded = yield* stage.load(id).pipe(
        Effect.provide(makeGitRunState(repository, stage.name)),
        Effect.mapError(
            (failure) => new Refused({ reason: `cannot read run ${id}: ${failure.detail ?? failure.operation}` }),
        ),
    )

    if (Option.isSome(recorded)) {
        const run = recorded.value

        if (run.status === 'finished') {
            const outcome = Option.getOrElse(run.outcome, () => 'no outcome')

            return yield* refuse(
                `run ${id} already finished (${outcome}); delete it with \`git update-ref -d ${runReferenceOf(stage.name, id)}\` to start over`,
            )
        }

        if (run.issue !== issueDigest(workItem.body)) {
            return yield* refuse(`the issue changed since run ${id} started`)
        }
    }

    const base = yield* Option.match(recorded, {
        onNone: () =>
            output(repository, ['rev-parse', '--verify', '--end-of-options', 'HEAD^{commit}'], 'HEAD is not a commit'),
        onSome: (run) =>
            output(
                repository,
                ['rev-parse', '--verify', '--end-of-options', run.base + '^{commit}'],
                `the base ${run.base} of run ${id} is missing`,
            ),
    })

    const tree = yield* output(repository, ['ls-tree', '-r', '-z', base], 'cannot list the HEAD tree')

    if (tree.split('\0').some((entry) => entry.startsWith('160000 '))) {
        return yield* refuse('HEAD has submodules')
    }

    const config = yield* loadConfig(repository, base)

    yield* checkChangeFolder(repository, issuePath, base, fixed)

    if (Option.isNone(recorded)) {
        yield* cleanWorktree(repository, issuePath)
    }

    const branch = yield* git(repository, ['show-ref', '--verify', '--quiet', `refs/heads/${branchOf(stage.name, id)}`])

    if (branch.code === 0) {
        return yield* refuse(`branch ${branchOf(stage.name, id)} already exists`)
    }

    const name = yield* output(repository, ['config', 'user.name'], 'set git user.name and user.email')
    const email = yield* output(repository, ['config', 'user.email'], 'set git user.name and user.email')

    if (name === '' || email === '') {
        return yield* refuse('set git user.name and user.email')
    }

    const sandbox = yield* Sandbox
    yield* sandbox.preflight.pipe(Effect.mapError((error) => new Refused({ reason: `host: ${error.reason}` })))

    return {
        repository,
        base,
        recorded,
        workItem,
        fixed,
        author: { name, email },
        key: request.key.value,
        endpoint: endpoint.value,
        config,
    } satisfies Prepared
})
