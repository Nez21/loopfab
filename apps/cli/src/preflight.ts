import { readFile, realpath } from 'node:fs/promises'
import { isIP } from 'node:net'
import { basename, relative, resolve } from 'node:path'

import { decodeWorkItem } from '@loopfab/contracts'
import type { WorkItem } from '@loopfab/contracts'
import { Sandbox } from '@loopfab/sandbox'
import { Effect, Option } from 'effect'
import type { Redacted } from 'effect'

import { Refused } from './errors.ts'
import { git } from './git.ts'
import { API_KEY_ENV } from './request.ts'
import type { RunRequest } from './request.ts'

export interface Prepared {
    readonly repository: string
    readonly gitDirectory: string
    readonly base: string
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
    const gitDirectory = yield* output(
        repository,
        ['rev-parse', '--path-format=absolute', '--git-common-dir'],
        'cannot locate the Git directory',
    )
    const base = yield* output(
        repository,
        ['rev-parse', '--verify', '--end-of-options', 'HEAD^{commit}'],
        'HEAD is not a commit',
    )

    const tree = yield* output(repository, ['ls-tree', '-r', '-z', base], 'cannot list the HEAD tree')

    if (tree.split('\0').some((entry) => entry.startsWith('160000 '))) {
        return yield* refuse('HEAD has submodules')
    }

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

    const branch = yield* git(repository, ['show-ref', '--verify', '--quiet', `refs/heads/loopfab/${workItem.id}`])

    if (branch.code === 0) {
        return yield* refuse(`branch loopfab/${workItem.id} already exists`)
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
        gitDirectory,
        base,
        workItem,
        author: { name, email },
        key: request.key.value,
        endpoint: endpoint.value,
    } satisfies Prepared
})
