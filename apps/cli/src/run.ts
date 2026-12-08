import type { BuildInput, BuildOutcome, StageFailure } from '@loopfab/build'
import type { RunState } from '@loopfab/contracts'
import type { Sandbox } from '@loopfab/sandbox'
import { makeOpenSpec } from '@loopfab/spec-egm-openspec'
import { makeGitRunState } from '@loopfab/state-gitref'
import { Effect, Option } from 'effect'

import { attemptInput } from './agent.ts'
import { preflight } from './preflight.ts'
import type { RunRequest } from './request.ts'
import { buildSettings } from './settings.ts'
import { STAGES } from './stage.ts'
import type { RunResult } from './summary.ts'

export type Build = (input: BuildInput) => Effect.Effect<BuildOutcome, StageFailure, Sandbox | RunState>

export const runIssue = Effect.fn('cli.run')(function* (request: RunRequest, build: Build) {
    const prepared = yield* preflight(request, STAGES.build, request.feedback).pipe(Effect.provide(makeOpenSpec()))
    const settings = yield* buildSettings(request, prepared.config)
    const message = Option.match(prepared.round, {
        onNone: () => `loopfab: ${prepared.workItem.id}`,
        onSome: (round) => `loopfab: ${prepared.workItem.id} feedback ${round}`,
    })
    const attempt = yield* attemptInput(request, settings.agent, prepared, message)

    const result: RunResult = yield* build({
        ...attempt,
        check: settings.check,
        maxRepairs: settings.maxRepairs,
        fixed: prepared.fixed,
        revision: Option.isSome(prepared.round),
    }).pipe(
        Effect.map((outcome) => ({ _tag: 'finished', outcome }) as const),
        Effect.catchTag('StageFailure', (failure) => Effect.succeed({ _tag: 'failed', failure } as const)),
        Effect.provide(makeGitRunState(prepared.repository, prepared.namespace)),
    )

    return { id: prepared.workItem.id, round: prepared.round, resumed: Option.isSome(prepared.recorded), result }
})
