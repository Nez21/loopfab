## Context

`workflows:` in `.loopfab/config.yaml` decodes with the `Workflows` schema in `apps/cli/src/workflow.ts`. Each entry is a full `Workflow` (`start`, optional `maxSteps`, `steps`). `decodeConfig` in `apps/cli/src/config.ts` then runs `workflowProblems` on the configured workflows, and `workflowsOf` spreads them over `BUILT_IN_WORKFLOWS`. The workflow runner reads the config from the base commit on every run and rerun and takes the workflow by name from `workflowsOf`. The run record stores only the workflow name, not its steps.

## Goals / Non-Goals

**Goals:**

- Let a configured workflow extend `feature` or `fix` and change only some steps.
- Keep every existing check and error path for the resulting workflow.

**Non-Goals:**

- Extending a configured workflow, or chains of `extends`.
- A way to clear `maxRuns` or `feedback` in a patch. A full step replaces the step without them.
- Printing the resolved workflow. That comes with `loopfab workflow show`.
- Any change to the runner, the run record or the built-in workflows.

## Decisions

- **`extends` names only built-in workflows.** There are no cycles or chains, and resolution order does not matter. `feature: { extends: feature }` needs no special case: `extends` always looks in `BUILT_IN_WORKFLOWS`, never in the config.
- **Resolve inside `decodeConfig`, before `workflowProblems`.** The decoded `RepositoryConfig.workflows` holds full workflows. `workflowsOf`, the runner, `examples.test.ts` and the checks keep their types. The resolved workflow is checked with the paths of the configured name, so a route left pointing to a removed step reads `workflows.<name>.steps.verify.on.failed: no step named repair`, as for a full workflow.
- **A step with `stage`, `gate` or `tool` is a full step; otherwise it is a patch.** The schema for a step under an extending workflow is a union of the existing `Step`, a patch struct (`feedback?`, `maxRuns?`, `on?`) and `null`. Excess keys are still refused, so `{ stage: build, gate: approval }` fails as today. A patch of an inherited gate or archive step may only set `on`. That is checked during resolution, because the patch struct alone cannot know the inherited kind.
- **`on` merges by outcome; `feedback` and `maxRuns` replace.** Most edits change one or two routes. Merging `on` lets a patch change those without restating the rest. An outcome is removed by routing it to `stop`, which matches an outcome with no route, so a patch needs no `null` inside `on`.
- **The full form stays without `extends`.** A workflow without `extends` must have `start` and `steps`, as today. With `extends`, both are optional. The two forms are separate schema members, so an error message points at the form the user wrote.
- **Built-in changes flow into extending workflows.** This is the point of `extends`. If a later built-in renames or removes a step that a patch names, the config is refused with exit 2 before any VM starts, with the path of the patch.

## Risks / Trade-offs

- [A built-in change alters an extending workflow without the user editing the config] → This is intended, and breaking built-in changes are already marked **BREAKING** in the CHANGELOG. A user who wants a fixed graph writes the full form.
- [A patch can't express "remove `maxRuns`"] → Rare. A full step replaces the inherited step, and it is one line.
- [The resolved graph is not visible] → Error messages name configured paths, and the built-in graphs are documented in `examples/full/.loopfab/config.yaml`. `loopfab workflow show` will print the resolved graph later.
