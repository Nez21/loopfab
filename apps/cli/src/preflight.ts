import { readFile, realpath } from 'node:fs/promises'
import { isIP } from 'node:net'
import { basename, relative, resolve } from 'node:path'

import { issueDigest, loadRun } from '@loopfab/build'
import type { RecordedRun } from '@loopfab/build'
import { decodeWorkItem } from '@loopfab/contracts'
import type { WorkItem } from '@loopfab/contracts'
import { Sandbox } from '@loopfab/sandbox'
import { makeGitRunState } from '@loopfab/state-gitref'
import { Effect, Option } from 'effect'
import type { Redacted } from 'effect'

import { Refused } from './errors.ts'
import { git } from './git.ts'
import { API_KEY_ENV } from './request.ts'
import type { RunRequest } from './request.ts'
import { describeOutcome } from './summary.ts'

export interface Prepared {
    readonly repository: string
    readonly base: string
    readonly recorded: Option.Option<RecordedRun>
    readonly workItem: WorkItem
    readonly author: { readonly name: string; readonly email: string }
    readonly key: Redacted.Redacted<string>
    readonly endpoint: URL
}

const refuse = (reason: string) => Effect.fail(new Refused({ reason }))

const readIssue = (path: string) =>
    Effect.tryPromise({
        try: () => readFile(path, 'utf8'),
        catch: () => new Refused({ reason: `cannot read issue file ${path}` }),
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

export const preflight = Effect.fn('cli.preflight')(function* (request: RunRequest) {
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
    const markdown = yield* readIssue(issuePath)
    const workItem = yield* decodeWorkItem(basename(issuePath), markdown).pipe(
        Effect.mapError((error) => new Refused({ reason: `issue file: ${error.reason}` })),
    )

    const repository = yield* output(request.cwd, ['rev-parse', '--show-toplevel'], 'not inside a Git repository')
    const id = workItem.id
    const recorded = yield* loadRun(id).pipe(
        Effect.provide(makeGitRunState(repository)),
        Effect.mapError(
            (failure) => new Refused({ reason: `cannot read run ${id}: ${failure.detail ?? failure.operation}` }),
        ),
    )

    if (Option.isSome(recorded)) {
        const run = recorded.value

        if (run.status === 'finished') {
            const outcome = Option.match(run.outcome, { onNone: () => 'no outcome', onSome: describeOutcome })

            return yield* refuse(
                `run ${id} already finished (${outcome}); delete it with \`git update-ref -d refs/loopfab/runs/${id}\` to start over`,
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

    if (Option.isNone(recorded)) {
        yield* cleanWorktree(repository, issuePath)
    }

    const branch = yield* git(repository, ['show-ref', '--verify', '--quiet', `refs/heads/loopfab/${id}`])

    if (branch.code === 0) {
        return yield* refuse(`branch loopfab/${id} already exists`)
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
        author: { name, email },
        key: request.key.value,
        endpoint: endpoint.value,
    } satisfies Prepared
})
