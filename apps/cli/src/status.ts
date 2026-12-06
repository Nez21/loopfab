import { loadRun } from '@loopfab/build'
import type { CheckResult, RecordedRun } from '@loopfab/build'
import { RunState } from '@loopfab/contracts'
import { makeGitRunState } from '@loopfab/state-gitref'
import { Effect, Option, Schema } from 'effect'

import { Refused } from './errors.ts'
import { git } from './git.ts'
import { describeOutcome } from './summary.ts'

export class UnknownRun extends Schema.TaggedError<UnknownRun>()('UnknownRun', {
    id: Schema.String,
}) {}

const repositoryOf = (cwd: string) =>
    git(cwd, ['rev-parse', '--show-toplevel']).pipe(
        Effect.flatMap((result) =>
            result.code === 0
                ? Effect.succeed(result.stdout.trim())
                : Effect.fail(new Refused({ reason: 'not inside a Git repository' })),
        ),
    )

const unreadable = (failure: { readonly operation: string; readonly detail?: string | undefined }) =>
    new Refused({ reason: `cannot read runs: ${failure.detail ?? failure.operation}` })

const outcomeOf = (run: RecordedRun) =>
    Option.match(run.outcome, { onNone: () => 'in progress', onSome: describeOutcome })

const describeCheck = (check: CheckResult) =>
    check._tag === 'exited' ? `exited ${check.exitCode}` : `timed out after ${check.timeoutMs} ms`

const details = (run: RecordedRun): string[] => {
    const reference = `refs/loopfab/runs/${run.id}`

    return [
        `run: ${run.id}`,
        `status: ${run.status}`,
        `base: ${run.base}`,
        `checkpoint: ${Option.getOrElse(run.checkpoint, () => 'none')}`,
        `outcome: ${outcomeOf(run)}`,
        ...run.checks.map((check, index) => `check ${index + 1}: ${describeCheck(check)}`),
        `history: git log ${reference}`,
        ...(run.checks.length === 0 ? [] : [`check output: git show ${reference}:files/checks/<n>.stdout`]),
    ]
}

export const showStatus = Effect.fn('cli.status')(function* (cwd: string, id: Option.Option<string>) {
    const repository = yield* repositoryOf(cwd)

    return yield* Effect.gen(function* () {
        if (Option.isSome(id)) {
            const run = yield* loadRun(id.value).pipe(Effect.mapError(unreadable))

            if (Option.isNone(run)) {
                return yield* new UnknownRun({ id: id.value })
            }

            return details(run.value)
        }

        const state = yield* RunState
        const runs = yield* state.list.pipe(Effect.mapError(unreadable))

        if (runs.length === 0) {
            return ['no runs recorded']
        }

        const lines: string[] = []

        for (const summary of runs) {
            const run = yield* loadRun(summary.id).pipe(Effect.mapError(unreadable))
            const outcome = Option.match(run, { onNone: () => 'unreadable', onSome: outcomeOf })
            lines.push(`${summary.id}\t${summary.status}\t${outcome}`)
        }

        return lines
    }).pipe(Effect.provide(makeGitRunState(repository)))
})
