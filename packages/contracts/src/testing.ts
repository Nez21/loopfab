import { Effect, Layer, Option, Schema } from 'effect'

import { Agent } from './agent.ts'
import { RunConflict, RunState, RunStateError, isRunFilePath } from './run-state.ts'
import type { StoredRun } from './run-state.ts'
import { Spec, listProblems } from './spec.ts'
import type { SpecError, SpecProblem } from './spec.ts'
import { WorkItemId } from './work-item.ts'
import type { WorkItem } from './work-item.ts'

export const makeAgentFake = (
    run: Agent['Service']['run'],
    session: Partial<Pick<Agent['Service'], 'save' | 'restore'>> = {},
): Layer.Layer<Agent> =>
    Layer.succeed(Agent, {
        run,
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
