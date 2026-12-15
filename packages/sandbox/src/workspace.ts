import { Effect } from 'effect'

import { InvalidSpec, WorkspaceError } from './errors.ts'
import type { CommandTimeout, ExportRejected, RuntimeFailure, WorkspaceStep } from './errors.ts'
import { exportFile } from './output.ts'
import type { ExecResult, Vm } from './sandbox.ts'
import { BUNDLE_DIRECTORY } from './spec.ts'

export const SOURCE = '/source'
export const WORK = '/work'

const COMMIT_ID = /^[0-9a-f]{40}([0-9a-f]{24})?$/
const REF = /^refs\/[A-Za-z0-9._/-]+$/
const STDERR_CAP = 4096
const MAX_BUNDLE_BYTES = 512 * 1024 * 1024

const GIT_ENV = {
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
}

const GIT_FLAGS = [
    '-c',
    'core.hooksPath=/dev/null',
    '-c',
    'commit.gpgSign=false',
    '-c',
    'tag.gpgSign=false',
    '-c',
    'core.fsmonitor=false',
    '-c',
    `safe.directory=${SOURCE}`,
    '-c',
    `safe.directory=${WORK}`,
]

export interface Identity {
    readonly name: string
    readonly email: string
    readonly timestamp: number
}

export type CommitResult =
    | { readonly _tag: 'Committed'; readonly commit: string; readonly tree: string }
    | { readonly _tag: 'NoChanges' }

export interface ExportedBundle {
    readonly hostPath: string
    readonly commit: string
    readonly ref: string
    readonly bytes: number
}

type Failure = WorkspaceError | CommandTimeout | RuntimeFailure

const capped = (text: string) => (text.length > STDERR_CAP ? `${text.slice(0, STDERR_CAP)}…` : text)

const stepError = (vm: Vm, step: WorkspaceStep, message: string, result?: ExecResult) =>
    new WorkspaceError({
        vm: vm.name,
        step,
        exitCode: result?.exitCode,
        stderr: capped(result?.stderr ?? ''),
        message,
    })

const git = (vm: Vm, step: WorkspaceStep, args: readonly string[], env: Readonly<Record<string, string>> = {}) =>
    vm
        .exec({ cmd: 'git', args: [...GIT_FLAGS, ...args], env: { ...GIT_ENV, ...env } })
        .pipe(
            Effect.flatMap((result) =>
                result.exitCode === 0
                    ? Effect.succeed(result.stdout.trim())
                    : Effect.fail(stepError(vm, step, `git ${args[0] ?? ''} exited with ${result.exitCode}`, result)),
            ),
        )

const requireMount = (vm: Vm, step: WorkspaceStep, guest: string, isWritable: boolean) => {
    const mount = vm.mounts.find((candidate) => candidate.guest === guest)

    if (mount === undefined || mount.writable !== isWritable) {
        return Effect.fail(
            stepError(vm, step, `${step} needs a ${isWritable ? 'writable' : 'read-only'} mount at ${guest}`),
        )
    }

    return Effect.succeed(mount)
}

const checkCommitId = (commit: string) =>
    COMMIT_ID.test(commit)
        ? Effect.void
        : Effect.fail(new InvalidSpec({ message: `"${commit}" is not a full commit id` }))

export const cloneWorkspace = (vm: Vm, base: string): Effect.Effect<void, Failure | InvalidSpec> =>
    Effect.gen(function* () {
        yield* checkCommitId(base)
        yield* requireMount(vm, 'clone', SOURCE, false)

        // `/work` may already hold files baked into the image, such as installed dependencies. Fill it in place:
        // a fresh repository, the source's branches and tags, then a forced checkout that overwrites tracked files
        // and keeps ignored ones.
        const run = Effect.gen(function* () {
            yield* vm.exec({ cmd: 'rm', args: ['-rf', `${WORK}/.git`] })
            yield* git(vm, 'clone', ['init', '--quiet', '--template=', WORK])
            yield* git(vm, 'clone', ['-C', WORK, 'remote', 'add', 'origin', SOURCE])
            yield* git(vm, 'clone', ['-C', WORK, 'fetch', '--quiet', 'origin'])
            yield* git(vm, 'clone', ['-C', WORK, 'checkout', '--quiet', '--force', '--detach', base])
            yield* git(vm, 'clone', ['-C', WORK, 'remote', 'remove', 'origin'])
        })

        yield* run.pipe(Effect.tapError(() => vm.exec({ cmd: 'rm', args: ['-rf', WORK] }).pipe(Effect.ignore)))
    })

export const commitWorkspace = (
    vm: Vm,
    base: string,
    message: string,
    identity: Identity,
): Effect.Effect<CommitResult, Failure | InvalidSpec> =>
    Effect.gen(function* () {
        yield* checkCommitId(base)

        const indexFile = `${WORK}/.git/loopfab-index`
        const indexEnv = { GIT_INDEX_FILE: indexFile }

        yield* git(vm, 'commit', ['-C', WORK, 'read-tree', base], indexEnv)
        yield* git(vm, 'commit', ['-C', WORK, 'add', '--all', '--', '.'], indexEnv)

        const tree = yield* git(vm, 'commit', ['-C', WORK, 'write-tree'], indexEnv)
        const baseTree = yield* git(vm, 'commit', ['-C', WORK, 'log', '-1', '--format=%T', base])

        yield* vm.exec({ cmd: 'rm', args: ['-f', indexFile] }).pipe(Effect.ignore)

        if (tree === baseTree) {
            return { _tag: 'NoChanges' } as const
        }

        const date = `${identity.timestamp} +0000`
        const commit = yield* git(vm, 'commit', ['-C', WORK, 'commit-tree', tree, '-p', base, '-m', message], {
            GIT_AUTHOR_NAME: identity.name,
            GIT_AUTHOR_EMAIL: identity.email,
            GIT_AUTHOR_DATE: date,
            GIT_COMMITTER_NAME: identity.name,
            GIT_COMMITTER_EMAIL: identity.email,
            GIT_COMMITTER_DATE: date,
        })

        return { _tag: 'Committed', commit, tree } as const
    })

export const exportBundle = (
    vm: Vm,
    options: { readonly base: string; readonly commit: string; readonly ref: string; readonly hostPath: string },
): Effect.Effect<ExportedBundle, Failure | ExportRejected | InvalidSpec> =>
    Effect.gen(function* () {
        const { base, commit, ref, hostPath } = options

        yield* checkCommitId(base)
        yield* checkCommitId(commit)

        if (!REF.test(ref) || ref.includes('..') || ref.endsWith('/') || ref.endsWith('.lock')) {
            return yield* new InvalidSpec({ message: `"${ref}" is not an allowed ref name` })
        }

        const guestPath = `${BUNDLE_DIRECTORY}/candidate.bundle`
        const prepare = yield* vm.exec({
            cmd: 'sh',
            args: ['-c', `rm -rf ${BUNDLE_DIRECTORY} && mkdir -p ${BUNDLE_DIRECTORY}`],
        })

        if (prepare.exitCode !== 0) {
            return yield* stepError(vm, 'export', `could not prepare ${BUNDLE_DIRECTORY}`, prepare)
        }

        yield* git(vm, 'export', ['-C', WORK, 'update-ref', ref, commit])
        yield* git(vm, 'export', ['-C', WORK, 'bundle', 'create', '--quiet', guestPath, ref, `^${base}`])

        const copied = yield* exportFile(vm, { guestPath, hostPath, maxBytes: MAX_BUNDLE_BYTES })

        return { hostPath, commit, ref, bytes: copied.bytes }
    })
