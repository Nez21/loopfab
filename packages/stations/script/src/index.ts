import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'

import {
    COMMIT_ID,
    checkDependencies,
    fromSandbox,
    reportCheck,
    scratchDirectory,
    seedSource,
    stageFailure,
} from '@loopfab/attempt'
import type { CheckResult, VmPreparation, VmResources } from '@loopfab/attempt'
import type { DependencyInput } from '@loopfab/dependencies'
import { Sandbox, SOURCE, WORK, cloneWorkspace } from '@loopfab/sandbox'
import type { AllowedHost } from '@loopfab/sandbox'
import { Effect, Option } from 'effect'

export { StageFailure } from '@loopfab/attempt'

const MAX_OUTPUT_BYTES = 64 * 1024

export interface ScriptInput {
    readonly repository: string
    readonly commit: string
    readonly command: string
    readonly image: string
    readonly timeoutMs: number
    readonly resources: VmResources
    readonly allow: readonly AllowedHost[]
    readonly dependencies: Option.Option<DependencyInput>
}

export type ScriptOutcome =
    | { readonly _tag: 'passed' }
    | { readonly _tag: 'failed'; readonly command: string; readonly check: CheckResult }

const execute = Effect.fnUntraced(function* (
    input: ScriptInput,
    source: string,
    preparation: Option.Option<VmPreparation>,
) {
    const sandbox = yield* Sandbox
    const mounts = Option.match(preparation, { onNone: () => [], onSome: (found) => found.mounts })
    const vm = yield* sandbox
        .create({
            label: 'script',
            image: input.image,
            mounts: [{ host: source, guest: SOURCE }, ...mounts],
            allow: input.allow,
            ...input.resources,
        })
        .pipe(Effect.mapError(fromSandbox('check', 'create-vm')))
    yield* cloneWorkspace(vm, input.commit).pipe(Effect.mapError(fromSandbox('check', 'clone-workspace')))

    if (Option.isSome(preparation)) {
        yield* preparation.value.prepare(vm)
    }

    return yield* vm
        .exec({
            cmd: 'sh',
            args: ['-c', input.command],
            cwd: WORK,
            timeoutMs: input.timeoutMs,
            maxOutputBytes: MAX_OUTPUT_BYTES,
        })
        .pipe(
            Effect.map((result): CheckResult => ({ _tag: 'exited', ...result })),
            Effect.catchTags({
                CommandTimeout: ({ timeoutMs, stdout, stderr }) =>
                    Effect.succeed<CheckResult>({ _tag: 'timed-out', timeoutMs, stdout, stderr }),
                RuntimeFailure: (failure) => Effect.fail(fromSandbox('check', 'run-script')(failure)),
            }),
        )
}, Effect.scoped)

const runOnCommit = Effect.fnUntraced(function* (input: ScriptInput) {
    if (!COMMIT_ID.test(input.commit)) {
        return yield* stageFailure('input', 'validate-commit')
    }

    if (input.command.trim() === '' || !Number.isSafeInteger(input.timeoutMs) || input.timeoutMs <= 0) {
        return yield* stageFailure('input', 'validate-script')
    }

    const scratch = yield* scratchDirectory
    const source = yield* seedSource(scratch, resolve(input.repository), input.commit)
    const dependencies = Option.isSome(input.dependencies)
        ? yield* checkDependencies(input.dependencies.value, 'check', input.image, source, input.commit)
        : undefined

    if (dependencies?._tag === 'failed') {
        return {
            _tag: 'failed',
            command: dependencies.command,
            check: dependencies.check,
        } satisfies ScriptOutcome as ScriptOutcome
    }

    const check = yield* reportCheck(
        'script',
        execute(input, source, Option.fromUndefinedOr(dependencies?.preparation)),
        randomUUID(),
    )

    return check._tag === 'exited' && check.exitCode === 0
        ? ({ _tag: 'passed' } satisfies ScriptOutcome)
        : ({ _tag: 'failed', command: input.command, check } satisfies ScriptOutcome)
})

export const runScript = Effect.fn('script.run')((input: ScriptInput) => Effect.scoped(runOnCommit(input)))
