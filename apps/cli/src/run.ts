import type { BuildInput, BuildOutcome, StageFailure } from '@loopfab/build'
import type { RunState } from '@loopfab/contracts'
import type { Sandbox } from '@loopfab/sandbox'
import { makeOpenSpec } from '@loopfab/spec-egm-openspec'
import { makeGitRunState } from '@loopfab/state-gitref'
import { Effect, Option } from 'effect'

import { attemptInput } from './agent.ts'
import { commitMessage } from './config.ts'
import { withRefusalWorkItem } from './errors.ts'
import { runStage } from './lifecycle.ts'
import { preflight } from './preflight.ts'
import type { RunRequest } from './request.ts'
import { buildSettings } from './settings.ts'
import { STAGES } from './stage.ts'
import type { RunResult } from './summary.ts'

export type Build = (input: BuildInput) => Effect.Effect<BuildOutcome, StageFailure, Sandbox | RunState>

export const runIssue = Effect.fn('cli.run')(function* (request: RunRequest, build: Build) {
    const prepared = yield* preflight(request, STAGES.build, request.feedback).pipe(Effect.provide(makeOpenSpec()))
    const settings = yield* buildSettings(request, prepared).pipe(withRefusalWorkItem(prepared.workItem.id))
    const message = Option.match(prepared.round, {
        onNone: () => commitMessage(prepared.config, 'build', prepared.workItem.id),
        onSome: (round) => `${commitMessage(prepared.config, 'build', prepared.workItem.id)} feedback ${round}`,
    })
    const attempt = yield* attemptInput(request, settings.agent, prepared, message).pipe(
        withRefusalWorkItem(prepared.workItem.id),
    )

    const result: RunResult = yield* runStage(
        build({
            ...attempt,
            check: settings.check,
            maxRepairs: settings.maxRepairs,
            paths: settings.paths,
            dependencies: settings.dependencies,
            fixed: prepared.fixed,
            replaces: Option.map(prepared.round, () => prepared.base),
        }),
        { workItem: prepared.workItem.id, stage: 'build', step: 'build' },
        (outcome) => outcome._tag,
    ).pipe(
        Effect.map((outcome) => ({ _tag: 'finished', outcome }) as const),
        Effect.catchTag('StageFailure', (failure) => Effect.succeed({ _tag: 'failed', failure } as const)),
        Effect.provide(makeGitRunState(prepared.repository, prepared.namespace)),
    )

    return { id: prepared.workItem.id, round: prepared.round, resumed: Option.isSome(prepared.recorded), result }
}, Effect.scoped)
