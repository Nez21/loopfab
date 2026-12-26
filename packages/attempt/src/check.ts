import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import { reportEvent, reportOperation, withEventSource } from '@loopfab/contracts'
import { Sandbox, SOURCE, WORK, cloneWorkspace } from '@loopfab/sandbox'
import { Effect, Option } from 'effect'

import { fromSandbox, stageFailure } from './failure.ts'
import { BASE_REF, fetchArgs, git, initBare, runGit } from './git.ts'
import type { AttemptInput, CheckResult, CheckSpec, CommitInput } from './model.ts'

const MAX_CHECK_OUTPUT_BYTES = 64 * 1024

export const makeCommit = Effect.fnUntraced(function* (
    phase: 'check' | 'publish',
    input: CommitInput,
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

export const runCheck = Effect.fnUntraced(function* (
    input: AttemptInput,
    check: CheckSpec,
    directory: string,
    source: string,
    tree: string,
) {
    return yield* runInterpretedCheck(input, check, directory, source, tree, Effect.succeed)
})

export const runInterpretedCheck = Effect.fnUntraced(function* <A extends CheckResult, E, R>(
    input: AttemptInput,
    check: CheckSpec,
    directory: string,
    source: string,
    tree: string,
    interpret: (result: CheckResult) => Effect.Effect<A, E, R>,
    isAccepted?: (result: A) => boolean,
) {
    return yield* reportCheck(
        check.label,
        Effect.scoped(
            Effect.gen(function* () {
                const snapshot = yield* makeCommit('check', input, source, tree, 'Loopfab check snapshot')
                const checkSource = join(directory, 'check.git')
                yield* initBare(directory, checkSource, input.base)
                yield* git('check', checkSource, 'seed-check-source', fetchArgs(source, `${snapshot}:${BASE_REF}`))
                yield* git('check', checkSource, 'select-check-snapshot', ['symbolic-ref', 'HEAD', BASE_REF])
                const sandbox = yield* Sandbox
                const vm = yield* sandbox
                    .create({
                        label: check.label,
                        image: check.image,
                        mounts: [{ host: checkSource, guest: SOURCE }, ...(check.preparation?.mounts ?? [])],
                        ...check.resources,
                    })
                    .pipe(Effect.mapError(fromSandbox('check', 'create-vm')))
                yield* cloneWorkspace(vm, snapshot).pipe(Effect.mapError(fromSandbox('check', 'clone-workspace')))

                if (check.preparation !== undefined) {
                    yield* check.preparation.prepare(vm)
                }

                return yield* vm
                    .exec({
                        cmd: 'sh',
                        args: ['-c', check.command],
                        cwd: WORK,
                        timeoutMs: check.timeoutMs,
                        maxOutputBytes: MAX_CHECK_OUTPUT_BYTES,
                    })
                    .pipe(
                        Effect.map((result): CheckResult => ({ _tag: 'exited', ...result })),
                        Effect.catchTags({
                            CommandTimeout: ({ timeoutMs, stdout, stderr }) =>
                                Effect.succeed<CheckResult>({ _tag: 'timed-out', timeoutMs, stdout, stderr }),
                            RuntimeFailure: (failure) => Effect.fail(fromSandbox('check', 'run-check')(failure)),
                        }),
                    )
            }),
        ).pipe(Effect.flatMap(interpret)),
        randomUUID(),
        isAccepted,
    )
})

export const publishCommit = Effect.fnUntraced(function* (
    repository: string,
    source: string,
    commit: string,
    branch: string,
    expected: Option.Option<string>,
) {
    const reference = `refs/heads/${branch}`
    const operation = Option.isSome(expected) ? 'update-branch' : 'create-branch'
    yield* git('publish', repository, 'transfer-commit', fetchArgs(source, commit))

    const update = yield* runGit('publish', repository, operation, ['update-ref', '--stdin'], {
        input: Buffer.from(
            Option.match(expected, {
                onNone: () => `option no-deref\ncreate ${reference} ${commit}\n`,
                onSome: (old) => `option no-deref\nupdate ${reference} ${commit} ${old}\n`,
            }),
        ),
    }).pipe(
        Effect.tap((result) =>
            result.code === 0 ? reportEvent({ type: 'published', data: { branch, commit } }) : Effect.void,
        ),
        Effect.uninterruptible,
    )

    if (update.code === 0) {
        return { _tag: 'published', branch, commit } as const
    }

    const current = yield* runGit('publish', repository, 'check-branch-conflict', [
        'rev-parse',
        '--verify',
        '--quiet',
        reference + '^{commit}',
    ])
    const isConflict = Option.match(expected, {
        onNone: () => current.code === 0,
        onSome: (old) => current.output.toString('utf8').trim() !== old,
    })

    if (isConflict) {
        return { _tag: 'branch-conflict' } as const
    }

    return yield* stageFailure('publish', operation, {
        exitCode: update.code,
        detail: update.stderr.toString('utf8'),
    })
})

export const publishTree = Effect.fnUntraced(function* (
    input: CommitInput,
    repository: string,
    source: string,
    tree: string,
    branch: string,
    expected: Option.Option<string> = Option.none(),
) {
    const commit = yield* makeCommit('publish', input, source, tree, input.message)

    return yield* publishCommit(repository, source, commit, branch, expected)
})

export const reportCheck = <A extends CheckResult, E, R>(
    name: string,
    check: Effect.Effect<A, E, R>,
    vm: string,
    isAccepted?: (result: A) => boolean,
) =>
    withEventSource(
        reportOperation(
            check,
            { type: 'check.started', data: { name } },
            (result) => ({ type: 'check.ended', data: { name, ...result } }),
            (result) =>
                result._tag === 'timed-out'
                    ? { outcome: 'timed-out' }
                    : {
                          outcome: (isAccepted?.(result) ?? result.exitCode === 0) ? 'succeeded' : 'failed',
                          exitCode: result.exitCode,
                      },
        ),
        { vm },
    )
