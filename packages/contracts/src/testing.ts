import { Clock, Effect, Layer, Option, Schema } from 'effect'

import { Agent } from './agent.ts'
import type { AgentError, Quota, TranscriptSink, TurnReport } from './agent.ts'
import { Benchmarks, BenchmarksError } from './benchmarks.ts'
import { logInputProblem } from './log.ts'
import { RunConflict, RunState, RunStateError, isRunFilePath } from './run-state.ts'
import type { StoredRun } from './run-state.ts'
import { Scores, ScoresError } from './scores.ts'
import { Spec, listProblems } from './spec.ts'
import type { SpecError, SpecProblem } from './spec.ts'
import { Telemetry, TelemetryError } from './telemetry.ts'
import { TranscriptError, Transcripts, transcriptInputProblem } from './transcripts.ts'
import { WorkItemId } from './work-item.ts'
import type { WorkItem } from './work-item.ts'

export const makeAgentFake = (
    run: (prompt: string, transcript?: TranscriptSink) => Effect.Effect<TurnReport | void, Quota | AgentError>,
    session: Partial<Pick<Agent['Service'], 'save' | 'restore'>> = {},
): Layer.Layer<Agent> =>
    Layer.succeed(Agent, {
        run: (prompt, transcript) => Effect.map(run(prompt, transcript), (report) => report ?? {}),
        save: session.save ?? Effect.succeed(Option.none()),
        restore: session.restore ?? (() => Effect.void),
    })

const isWorkItemId = Schema.is(WorkItemId)

const copyFiles = (files: ReadonlyMap<string, Uint8Array>): ReadonlyMap<string, Uint8Array> =>
    new Map([...files].map(([path, data]) => [path, Uint8Array.from(data)]))

export const makeRunStateFake = (): Layer.Layer<RunState> =>
    Layer.sync(RunState, () => {
        const runs = new Map<string, StoredRun>()
        let revisions = 0

        return {
            load: (id) =>
                Effect.sync(() => {
                    const run = runs.get(id)

                    return run === undefined ? Option.none() : Option.some({ ...run, files: copyFiles(run.files) })
                }),
            save: (id, snapshot, expected) =>
                Effect.suspend((): Effect.Effect<string, RunConflict | RunStateError> => {
                    if (!isWorkItemId(id) || snapshot.files.keys().some((path) => !isRunFilePath(path))) {
                        return Effect.fail(new RunStateError({ operation: 'validate', id }))
                    }

                    if (runs.get(id)?.revision !== Option.getOrUndefined(expected)) {
                        return Effect.fail(new RunConflict({ id }))
                    }

                    revisions++
                    const revision = `fake-${revisions}`
                    runs.set(id, {
                        id,
                        revision,
                        status: snapshot.status,
                        checkpoint: snapshot.checkpoint,
                        files: copyFiles(snapshot.files),
                    })

                    return Effect.succeed(revision)
                }),
            list: Effect.sync(() =>
                runs
                    .values()
                    .map(({ id, status, revision }) => ({ id, status, revision }))
                    .toArray()
                    .toSorted((left, right) => left.id.localeCompare(right.id)),
            ),
        }
    })

export const makeTelemetryFake = (): Layer.Layer<Telemetry> =>
    Layer.sync(Telemetry, () => {
        const logs = new Map<string, { entries: string[]; appendedAt: number }>()

        return {
            append: (id, entry) =>
                Effect.suspend(() => {
                    const problem = logInputProblem(id, entry)

                    if (problem !== undefined) {
                        return Effect.fail(new TelemetryError({ operation: 'validate', id, detail: problem }))
                    }

                    return Effect.map(Clock.currentTimeMillis, (appendedAt) => {
                        logs.set(id, { entries: [...(logs.get(id)?.entries ?? []), entry], appendedAt })
                    })
                }),
            read: (id) =>
                Effect.sync(() => Option.fromNullishOr(logs.get(id)).pipe(Option.map(({ entries }) => [...entries]))),
            list: Effect.sync(() => [...logs].map(([id, { appendedAt }]) => ({ id, appendedAt }))),
        }
    })

const makeLogFake = <E>(fail: (failure: { operation: string; id: string; detail: string }) => E) => {
    const logs = new Map<string, readonly string[]>()

    return {
        append: (id: string, entry: string) =>
            Effect.suspend(() => {
                const problem = logInputProblem(id, entry)

                return problem === undefined
                    ? Effect.sync(() => void logs.set(id, [...(logs.get(id) ?? []), entry]))
                    : Effect.fail(fail({ operation: 'validate', id, detail: problem }))
            }),
        read: (id: string) => Effect.sync(() => Option.fromNullishOr(logs.get(id))),
    }
}

export const makeScoresFake = (): Layer.Layer<Scores> =>
    Layer.sync(Scores, () => makeLogFake((failure) => new ScoresError(failure)))

export const makeBenchmarksFake = (): Layer.Layer<Benchmarks> =>
    Layer.sync(Benchmarks, () => makeLogFake((failure) => new BenchmarksError(failure)))

const withTranscriptId = <A>(id: string, use: () => A) =>
    Effect.suspend(() => {
        const problem = transcriptInputProblem(id)

        return problem === undefined
            ? Effect.sync(use)
            : Effect.fail(new TranscriptError({ operation: 'validate', id, detail: problem }))
    })

export const makeTranscriptsFake = (): Layer.Layer<Transcripts> =>
    Layer.sync(Transcripts, () => {
        const kept = new Map<string, readonly string[]>()

        return {
            add: (id, transcript) =>
                withTranscriptId(id, () => void kept.set(id, [...(kept.get(id) ?? []), transcript])),
            list: (id) => withTranscriptId(id, () => (kept.get(id) ?? []).map((_, index) => index + 1)),
            read: (id, number) => withTranscriptId(id, () => Option.fromNullishOr(kept.get(id)?.[number - 1])),
        }
    })

export const makeSpecFake = (
    problems: (item: WorkItem, stdout: string) => Effect.Effect<readonly SpecProblem[], SpecError> = () =>
        Effect.succeed([]),
): Layer.Layer<Spec> =>
    Layer.succeed(Spec, {
        draft: (item) => ({ directory: `specs/${item.id}`, prompt: `Draft specs/${item.id}:\n${item.body}` }),
        revise: (item, feedback) => ({
            directory: `specs/${item.id}`,
            prompt: `Revise specs/${item.id}:\n${feedback}\n\n${item.body}`,
        }),
        check: (item) => `check-spec ${item.id}`,
        problems: (item, output) => problems(item, output.stdout),
        repairPrompt: (item, list) => `Fix specs/${item.id}:\n${listProblems(list)}`,
        implementation: (id) => ({ directory: `specs/${id}`, prompt: `Implement specs/${id}`, editable: ['tasks.md'] }),
        conformance: (id) => ({ directory: `specs/${id}`, prompt: `Compare the code with specs/${id}` }),
        archive: (id) => ({ directory: `specs/${id}`, command: `archive-spec ${id}`, paths: ['specs/'] }),
        scenarios: (id) => ({ command: `list-scenarios ${id}`, read: () => Effect.succeed([]) }),
    })
