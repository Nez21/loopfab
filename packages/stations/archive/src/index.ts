import { randomUUID } from 'node:crypto'
import { join, posix, resolve } from 'node:path'

import {
    CANDIDATE_REF,
    COMMIT_ID,
    fetchCandidate,
    fromSandbox,
    git,
    inspectTree,
    publishTree,
    reportCheck,
    scratchDirectory,
    seedSource,
    stageFailure,
} from '@loopfab/attempt'
import type { CheckResult, CommitInput } from '@loopfab/attempt'
import { Spec, WorkItemId } from '@loopfab/contracts'
import { Sandbox, SOURCE, WORK, cloneWorkspace, commitWorkspace, exportBundle } from '@loopfab/sandbox'
import { Effect, Option, Schema } from 'effect'

export { StageFailure } from '@loopfab/attempt'

const MAX_OUTPUT_BYTES = 64 * 1024
const LITERAL = { GIT_LITERAL_PATHSPECS: '1' }

export interface ArchiveInput extends CommitInput {
    readonly repository: string
    readonly id: string
    readonly branch: string
    readonly image: string
    readonly timeoutMs: number
}

export type ArchiveOutcome =
    | { readonly _tag: 'archived'; readonly branch: string; readonly commit: string }
    | { readonly _tag: 'skipped' }
    | { readonly _tag: 'archive-failed'; readonly check: CheckResult }
    | { readonly _tag: 'invalid-candidate'; readonly path?: string }
    | { readonly _tag: 'branch-conflict' }

const isRelativePath = (path: string) =>
    path !== '' && !path.startsWith('/') && posix.normalize(path) === path && !path.split('/').includes('..')

const isPrefix = (prefix: string) => prefix.endsWith('/') && isRelativePath(prefix.slice(0, -1))

const invalid = (path?: string): ArchiveOutcome => ({
    _tag: 'invalid-candidate',
    ...(path !== undefined && { path }),
})

const runCommand = Effect.fnUntraced(function* (input: ArchiveInput, source: string, command: string, bundle: string) {
    const { vm, ...check } = yield* reportCheck(
        'archive',
        Effect.gen(function* () {
            const sandbox = yield* Sandbox
            const vm = yield* sandbox
                .create({ label: 'archive', image: input.image, mounts: [{ host: source, guest: SOURCE }] })
                .pipe(Effect.mapError(fromSandbox('capture', 'create-vm')))
            yield* cloneWorkspace(vm, input.base).pipe(Effect.mapError(fromSandbox('capture', 'clone-workspace')))

            const result = yield* vm
                .exec({
                    cmd: 'sh',
                    args: ['-c', command],
                    cwd: WORK,
                    timeoutMs: input.timeoutMs,
                    maxOutputBytes: MAX_OUTPUT_BYTES,
                })
                .pipe(
                    Effect.map((result): CheckResult => ({ _tag: 'exited', ...result })),
                    Effect.catchTags({
                        CommandTimeout: ({ timeoutMs, stdout, stderr }) =>
                            Effect.succeed<CheckResult>({ _tag: 'timed-out', timeoutMs, stdout, stderr }),
                        RuntimeFailure: (failure) => Effect.fail(fromSandbox('capture', 'run-archive')(failure)),
                    }),
                )

            return { ...result, vm }
        }),
        randomUUID(),
    )

    if (check._tag !== 'exited' || check.exitCode !== 0) {
        return { _tag: 'archive-failed', check } as const
    }

    const candidate = yield* commitWorkspace(vm, input.base, input.message, input.identity).pipe(
        Effect.mapError(fromSandbox('capture', 'commit-workspace')),
    )

    if (candidate._tag === 'NoChanges') {
        return { _tag: 'no-changes' } as const
    }

    yield* exportBundle(vm, { base: input.base, commit: candidate.commit, ref: CANDIDATE_REF, hostPath: bundle }).pipe(
        Effect.mapError(fromSandbox('capture', 'export-bundle')),
    )

    return { _tag: 'captured', commit: candidate.commit } as const
})

const changedPaths = Effect.fnUntraced(function* (source: string, base: string, commit: string) {
    const output = yield* git('intake', source, 'diff-candidate', [
        'diff',
        '--name-only',
        '-z',
        '--no-renames',
        base,
        commit,
    ])

    return output
        .toString('utf8')
        .split('\0')
        .filter((path) => path !== '')
})

const archiveChange = Effect.fnUntraced(function* (input: ArchiveInput) {
    if (!Schema.is(WorkItemId)(input.id)) {
        return yield* stageFailure('input', 'validate-id')
    }

    if (!COMMIT_ID.test(input.base)) {
        return yield* stageFailure('input', 'validate-base')
    }

    if (!Number.isSafeInteger(input.timeoutMs) || input.timeoutMs <= 0) {
        return yield* stageFailure('input', 'validate-timeout')
    }

    const archive = (yield* Spec).archive(input.id)

    if (!isRelativePath(archive.directory) || archive.paths.length === 0 || !archive.paths.every(isPrefix)) {
        return yield* stageFailure('input', 'validate-archive')
    }

    const repository = resolve(input.repository)
    const scratch = yield* scratchDirectory
    const source = yield* seedSource(scratch, repository, input.base)
    const present = yield* git(
        'intake',
        source,
        'find-change',
        ['ls-tree', '-d', '--full-tree', input.base, '--', archive.directory],
        { env: LITERAL },
    )

    if (present.length === 0) {
        return { _tag: 'skipped' } satisfies ArchiveOutcome as ArchiveOutcome
    }

    const bundle = join(scratch, 'candidate.bundle')
    const ran = yield* Effect.scoped(runCommand(input, source, archive.command, bundle))

    if (ran._tag === 'archive-failed') {
        return ran satisfies ArchiveOutcome as ArchiveOutcome
    }

    if (ran._tag === 'no-changes' || !(yield* fetchCandidate(source, input.base, bundle, ran.commit))) {
        return invalid()
    }

    const tree = yield* inspectTree(source, ran.commit)

    if (tree === undefined) {
        return invalid()
    }

    const outside = (yield* changedPaths(source, input.base, ran.commit)).find((path) =>
        archive.paths.every((prefix) => !path.startsWith(prefix)),
    )

    if (outside !== undefined) {
        return invalid(outside)
    }

    if (tree.keys().some((path) => path.startsWith(`${archive.directory}/`))) {
        return invalid(archive.directory)
    }

    const treeId = (yield* git('intake', source, 'read-tree-id', ['rev-parse', ran.commit + '^{tree}']))
        .toString('utf8')
        .trim()
    const published = yield* publishTree(input, repository, source, treeId, input.branch, Option.some(input.base))

    return published._tag === 'published'
        ? ({ _tag: 'archived', branch: published.branch, commit: published.commit } satisfies ArchiveOutcome)
        : ({ _tag: 'branch-conflict' } satisfies ArchiveOutcome as ArchiveOutcome)
})

export const runArchive = Effect.fn('archive.run')((input: ArchiveInput) => Effect.scoped(archiveChange(input)))
