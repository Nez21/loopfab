import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import { Agent, reportEvent, reportOperation, withEventSource } from '@loopfab/contracts'
import type { AgentSession, EventResult, TokenUsage } from '@loopfab/contracts'
import {
    Sandbox,
    SOURCE,
    WORK,
    cloneWorkspace,
    commitWorkspace,
    exportBundle,
    stopGuestProcesses,
} from '@loopfab/sandbox'
import type { Vm } from '@loopfab/sandbox'
import { Context, Effect, Layer, Option } from 'effect'

import { fromSandbox, stageFailure } from './failure.ts'
import { CANDIDATE_REF, fetchArgs, git } from './git.ts'
import type { AttemptInput } from './model.ts'

const GUEST_GIT_ENV = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' }

const restoreGit = (vm: Vm, args: readonly string[]) =>
    vm
        .exec({
            cmd: 'git',
            args: ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-C', WORK, ...args],
            env: GUEST_GIT_ENV,
        })
        .pipe(
            Effect.mapError(fromSandbox('capture', 'restore-checkpoint')),
            Effect.flatMap((result) =>
                result.exitCode === 0
                    ? Effect.void
                    : Effect.fail(
                          stageFailure('capture', 'restore-checkpoint', {
                              exitCode: result.exitCode,
                              detail: result.stderr,
                          }),
                      ),
            ),
        )

export const openSession = Effect.fnUntraced(function* (
    input: AttemptInput,
    source: string,
    checkpoint: Option.Option<string>,
    saved: Option.Option<AgentSession>,
) {
    const sandbox = yield* Sandbox
    const vm = yield* sandbox
        .create({
            ...input.agentVm,
            mounts: [
                { host: source, guest: SOURCE },
                ...(input.agentMounts ?? []),
                ...(input.agentPreparation?.mounts ?? []),
            ],
        })
        .pipe(Effect.mapError(fromSandbox('capture', 'create-vm')))
    yield* cloneWorkspace(vm, input.base).pipe(Effect.mapError(fromSandbox('capture', 'clone-workspace')))

    if (input.agentPreparation !== undefined) {
        yield* input.agentPreparation.prepare(vm)
    }

    if (Option.isSome(checkpoint)) {
        yield* restoreGit(vm, ['read-tree', '-u', '--reset', checkpoint.value])
        yield* restoreGit(vm, ['reset', '--quiet'])
    }

    const agent = Context.get(yield* Layer.build(input.bindAgent(vm)), Agent)

    if (Option.isSome(saved)) {
        yield* agent
            .restore(saved.value)
            .pipe(
                Effect.mapError((error) =>
                    stageFailure('capture', 'restore-session', { exitCode: error.exitCode, detail: error.reason }),
                ),
            )
    }

    return { vm, agent, vmId: randomUUID() }
})

export type Session = Effect.Success<ReturnType<typeof openSession>>

export const captureCandidate = Effect.fnUntraced(function* (
    input: AttemptInput,
    session: Session,
    prompt: string,
    directory: string,
) {
    const { vm, agent } = session
    const turn = yield* runAgentTurn(agent, session.vmId, prompt)

    if (turn._tag === 'Failure') {
        const failure = turn.failure

        return failure._tag === 'quota'
            ? ({ _tag: 'quota' } as const)
            : ({
                  _tag: 'agent-error',
                  reason: failure.reason,
                  ...(failure.exitCode !== undefined && { exitCode: failure.exitCode }),
              } as const)
    }

    yield* stopGuestProcesses(vm).pipe(Effect.mapError(fromSandbox('capture', 'stop-agent-processes')))

    const candidate = yield* commitWorkspace(vm, input.base, input.message, input.identity).pipe(
        Effect.mapError(fromSandbox('capture', 'commit-workspace')),
    )

    if (candidate._tag === 'NoChanges') {
        return { _tag: 'no-changes' } as const
    }

    const bundle = yield* exportBundle(vm, {
        base: input.base,
        commit: candidate.commit,
        ref: CANDIDATE_REF,
        hostPath: join(directory, 'candidate.bundle'),
    }).pipe(Effect.mapError(fromSandbox('capture', 'export-bundle')))

    return { _tag: 'captured', bundle } as const
})

export const keepCheckpoint = Effect.fnUntraced(function* (
    repository: string,
    session: Session,
    source: string,
    commit: Option.Option<string>,
) {
    if (Option.isSome(commit)) {
        yield* git('state', repository, 'keep-checkpoint', fetchArgs(source, commit.value))
    }

    const saved = yield* session.agent.save.pipe(
        Effect.mapError((error) =>
            stageFailure('capture', 'save-session', { exitCode: error.exitCode, detail: error.reason }),
        ),
    )

    return { checkpoint: commit, session: saved }
})

export const runAgentTurn = (agent: Agent['Service'], vm: string, prompt: string) =>
    Effect.suspend(() =>
        withEventSource(
            reportOperation(
                Effect.result(agent.run(prompt, reportEvent)),
                { type: 'turn.started', data: { prompt } },
                (data) => ({ type: 'turn.ended', data }),
                (result): EventResult & { readonly usage?: TokenUsage } => {
                    if (result._tag === 'Success') {
                        const { usage } = result.success

                        return { outcome: 'succeeded', ...(usage !== undefined && { usage }) }
                    }

                    const failure = result.failure

                    return failure._tag === 'quota'
                        ? { outcome: 'quota' }
                        : {
                              outcome: failure.reason === 'timeout' ? 'timeout' : failure._tag,
                              reason: failure.reason,
                              ...(failure.exitCode !== undefined && { exitCode: failure.exitCode }),
                          }
                },
            ),
            { vm, turn: randomUUID() },
        ),
    )
