import { join } from 'node:path'

import { Sandbox, SOURCE, WORK, cloneWorkspace } from '@loopfab/sandbox'
import { Effect } from 'effect'

import { BASE_REF, fetchArgs, git, initBare, runGit } from './git.ts'
import { BuildFailure } from './model.ts'
import type { BuildInput, CheckResult } from './model.ts'

const MAX_CHECK_OUTPUT_BYTES = 64 * 1024

const makeCommit = Effect.fnUntraced(function* (
    phase: 'check' | 'publish',
    input: BuildInput,
    source: string,
    tree: string,
    message: string,
) {
    const { name, email, timestamp } = input.identity
    const date = `${timestamp} +0000`
    const commit = yield* git(phase, source, 'commit-tree', ['commit-tree', tree, '-p', input.base, '-m', message], {
        env: {
            GIT_AUTHOR_NAME: name,
            GIT_AUTHOR_EMAIL: email,
            GIT_AUTHOR_DATE: date,
            GIT_COMMITTER_NAME: name,
            GIT_COMMITTER_EMAIL: email,
            GIT_COMMITTER_DATE: date,
        },
    })

    return commit.toString('utf8').trim()
})

export const checkCandidate = Effect.fnUntraced(function* (
    input: BuildInput,
    directory: string,
    source: string,
    tree: string,
) {
    const snapshot = yield* makeCommit('check', input, source, tree, 'Loopfab check snapshot')
    const checkSource = join(directory, 'check.git')
    yield* initBare(directory, checkSource, input.base)
    yield* git('check', checkSource, 'seed-check-source', fetchArgs(source, `${snapshot}:${BASE_REF}`))
    yield* git('check', checkSource, 'select-check-snapshot', ['symbolic-ref', 'HEAD', BASE_REF])

    return yield* Effect.scoped(
        Effect.gen(function* () {
            const sandbox = yield* Sandbox
            const vm = yield* sandbox
                .create({
                    label: 'build-check',
                    image: input.checkImage,
                    mounts: [{ host: checkSource, guest: SOURCE }],
                })
                .pipe(Effect.mapError(() => new BuildFailure({ phase: 'check', operation: 'create-vm' })))
            yield* cloneWorkspace(vm, snapshot).pipe(
                Effect.mapError(() => new BuildFailure({ phase: 'check', operation: 'clone-workspace' })),
            )

            return yield* vm
                .exec({
                    cmd: 'sh',
                    args: ['-c', input.check.command],
                    cwd: WORK,
                    timeoutMs: input.check.timeoutMs,
                    maxOutputBytes: MAX_CHECK_OUTPUT_BYTES,
                })
                .pipe(
                    Effect.map((result): CheckResult => ({ _tag: 'exited', ...result })),
                    Effect.catchTags({
                        CommandTimeout: ({ timeoutMs, stdout, stderr }) =>
                            Effect.succeed<CheckResult>({ _tag: 'timed-out', timeoutMs, stdout, stderr }),
                        RuntimeFailure: () => new BuildFailure({ phase: 'check', operation: 'run-check' }),
                    }),
                )
        }),
    )
})

export const publishCandidate = Effect.fnUntraced(function* (
    input: BuildInput,
    repository: string,
    source: string,
    tree: string,
    check: CheckResult,
) {
    const commit = yield* makeCommit('publish', input, source, tree, input.message)
    const branch = `loopfab/${input.workItem.id}`
    const reference = `refs/heads/${branch}`
    yield* git('publish', repository, 'transfer-commit', fetchArgs(source, commit))

    const update = yield* runGit('publish', repository, 'create-branch', ['update-ref', '--stdin'], {
        input: Buffer.from(`option no-deref\ncreate ${reference} ${commit}\n`),
    })

    if (update.code === 0) {
        return { _tag: 'published', branch, commit, check } as const
    }

    const existing = yield* runGit('publish', repository, 'check-branch-conflict', ['show-ref', '--exists', reference])

    if (existing.code === 0) {
        return { _tag: 'branch-conflict', check } as const
    }

    return yield* new BuildFailure({ phase: 'publish', operation: 'create-branch' })
})
