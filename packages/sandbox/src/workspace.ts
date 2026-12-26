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
const CANDIDATE_TIMEOUT_MS = 10 * 60 * 1000
const CANDIDATE_REPOSITORY = `${BUNDLE_DIRECTORY}/candidate.git`
const CANDIDATE_BUNDLE = `${BUNDLE_DIRECTORY}/candidate.bundle`
const CANDIDATE_ENV = { GIT_DIR: CANDIDATE_REPOSITORY, GIT_WORK_TREE: WORK }

const BORROW_OBJECTS = `mkdir -p "$2/objects/info" && printf '%s\\n' "$1" > "$2/objects/info/alternates"`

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
        .exec({
            cmd: 'git',
            args: [...GIT_FLAGS, ...args],
            env: { ...GIT_ENV, ...env },
            ...(step !== 'clone' && { timeoutMs: CANDIDATE_TIMEOUT_MS }),
        })
        .pipe(
            Effect.flatMap((result) =>
                result.exitCode === 0
                    ? Effect.succeed(result.stdout.trim())
                    : Effect.fail(stepError(vm, step, `git ${args[0] ?? ''} exited with ${result.exitCode}`, result)),
            ),
        )

const sourceFormat = (vm: Vm, step: WorkspaceStep) => git(vm, step, ['-C', SOURCE, 'rev-parse', '--show-object-format'])

const requireSource = (vm: Vm, step: WorkspaceStep) =>
    vm.mounts.some(({ guest, writable }) => guest === SOURCE && !writable)
        ? Effect.void
        : Effect.fail(stepError(vm, step, `${step} needs a read-only mount at ${SOURCE}`))

const checkCommitId = (commit: string) =>
    COMMIT_ID.test(commit)
        ? Effect.void
        : Effect.fail(new InvalidSpec({ message: `"${commit}" is not a full commit id` }))

export const cloneWorkspace = (vm: Vm, base: string): Effect.Effect<void, Failure | InvalidSpec> =>
    Effect.gen(function* () {
        yield* checkCommitId(base)
        yield* requireSource(vm, 'clone')

        const clone = Effect.gen(function* () {
            yield* vm.exec({ cmd: 'rm', args: ['-rf', `${WORK}/.git`] })
            const format = yield* sourceFormat(vm, 'clone')
            yield* git(vm, 'clone', ['init', '--quiet', '--template=', `--object-format=${format}`, WORK])
            yield* git(vm, 'clone', ['-C', WORK, 'remote', 'add', 'origin', SOURCE])
            yield* git(vm, 'clone', ['-C', WORK, 'fetch', '--quiet', 'origin'])
            yield* git(vm, 'clone', ['-C', WORK, 'checkout', '--quiet', '--force', '--detach', base])
            yield* git(vm, 'clone', ['-C', WORK, 'remote', 'remove', 'origin'])
        })

        yield* clone.pipe(Effect.tapError(() => vm.exec({ cmd: 'rm', args: ['-rf', WORK] }).pipe(Effect.ignore)))
    })

const run = (vm: Vm, step: WorkspaceStep, what: string, command: string, args: readonly string[]) =>
    vm
        .exec({ cmd: command, args, timeoutMs: CANDIDATE_TIMEOUT_MS })
        .pipe(
            Effect.flatMap((result) =>
                result.exitCode === 0 ? Effect.void : Effect.fail(stepError(vm, step, `could not ${what}`, result)),
            ),
        )

const createCandidateRepository = (vm: Vm) =>
    Effect.gen(function* () {
        const format = yield* sourceFormat(vm, 'commit')
        const objects = yield* git(vm, 'commit', [
            '-C',
            SOURCE,
            'rev-parse',
            '--path-format=absolute',
            '--git-path',
            'objects',
        ])

        yield* run(vm, 'commit', `clear ${BUNDLE_DIRECTORY}`, 'rm', ['-rf', BUNDLE_DIRECTORY])
        yield* git(vm, 'commit', [
            'init',
            '--quiet',
            '--bare',
            '--template=',
            `--object-format=${format}`,
            CANDIDATE_REPOSITORY,
        ])
        yield* run(vm, 'commit', `prepare ${CANDIDATE_REPOSITORY}`, 'sh', [
            '-c',
            BORROW_OBJECTS,
            'borrow',
            objects,
            CANDIDATE_REPOSITORY,
        ])
    })

export const commitWorkspace = (
    vm: Vm,
    base: string,
    message: string,
    identity: Identity,
): Effect.Effect<CommitResult, Failure | InvalidSpec> =>
    Effect.gen(function* () {
        yield* checkCommitId(base)
        yield* requireSource(vm, 'commit')
        yield* createCandidateRepository(vm)

        yield* git(vm, 'commit', ['-C', WORK, 'read-tree', base], CANDIDATE_ENV)
        yield* git(vm, 'commit', ['-C', WORK, 'add', '--all', '--', '.'], CANDIDATE_ENV)

        const tree = yield* git(vm, 'commit', ['-C', WORK, 'write-tree'], CANDIDATE_ENV)
        const baseTree = yield* git(vm, 'commit', ['-C', WORK, 'log', '-1', '--format=%T', base], CANDIDATE_ENV)

        if (tree === baseTree) {
            return { _tag: 'NoChanges' } as const
        }

        const date = `${identity.timestamp} +0000`
        const commit = yield* git(vm, 'commit', ['-C', WORK, 'commit-tree', tree, '-p', base, '-m', message], {
            ...CANDIDATE_ENV,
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

        yield* run(vm, 'export', `clear ${CANDIDATE_BUNDLE}`, 'rm', ['-rf', CANDIDATE_BUNDLE])
        yield* git(vm, 'export', ['-C', WORK, 'update-ref', ref, commit], CANDIDATE_ENV)
        yield* git(
            vm,
            'export',
            ['-C', WORK, 'bundle', 'create', '--quiet', CANDIDATE_BUNDLE, ref, `^${base}`],
            CANDIDATE_ENV,
        )

        const copied = yield* exportFile(vm, { guestPath: CANDIDATE_BUNDLE, hostPath, maxBytes: MAX_BUNDLE_BYTES })

        return { hostPath, commit, ref, bytes: copied.bytes }
    })
