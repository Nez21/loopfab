## Why

A repository that wants a small change to a built-in workflow has to copy all of it into `workflows:`. Adding an approval gate after the spec of `feature`, or allowing one more `repair`, takes a copy of nine steps. The copy also stops following the built-in. When `feature` changed to review before verify, a repository with a copy kept the old order and its routes without any warning. Letting a workflow extend a built-in and patch only the steps it changes keeps configs short and keeps the rest of the built-in current.

## What Changes

- A workflow in `.loopfab/config.yaml` MAY declare `extends: <built-in>` (`feature` or `fix`). Its `start` and `maxSteps` are optional and inherited when omitted. Its `steps` are optional, and each entry is one of:
  - a full step (with `stage`, `gate` or `tool`), which adds the step or replaces the inherited step of that name;
  - a patch (only `feedback`, `maxRuns` or `on`) of an inherited step: `feedback` and `maxRuns` replace the inherited value, and `on` merges by outcome, so other inherited routes stay;
  - `null`, which removes the inherited step.
- The resolved workflow goes through every existing workflow check, with the same paths. A patch that leaves a route to a removed step is refused like any other route to a missing step.
- New refusals, with exit 2 and the path: `extends` that names no built-in workflow; a patch or `null` for a step the built-in does not have; a patch that sets `feedback` or `maxRuns` on an approval gate or an archive step.
- A workflow named like a built-in that extends that built-in replaces it, as a full workflow of that name does today.
- A full workflow (without `extends`) works as before.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli/config`: declaring workflows gains `extends` and step patches, and the refusals for patches that don't fit the built-in.

## Impact

- `apps/cli/src/workflow.ts`: the schema of a configured workflow and the resolution of `extends` against `BUILT_IN_WORKFLOWS`.
- `apps/cli/src/config.ts`: `decodeConfig` resolves workflows before `workflowProblems`, so `workflowsOf` and the workflow runner keep receiving full workflows.
- `apps/cli` tests: `workflow.test.ts` and `examples.test.ts`.
- Docs: CHANGELOG, the `workflows:` comment and an extending example in `examples/full/.loopfab/config.yaml`, `apps/cli/AGENTS.md`.
- Out of scope: extending a configured workflow, and a command that prints the resolved workflow (planned with `loopfab workflow show`).
