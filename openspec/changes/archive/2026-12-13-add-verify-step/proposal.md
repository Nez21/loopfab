## Why

`loopfab verify` judges a build from hidden acceptance tests, but workflows can't run it, so `loopfab run feature` still goes from build straight to review. Acceptance should run before review, and failed scenarios should go back to the build a bounded number of times.

## What Changes

- New workflow step kind `{ stage: verify }`. It verifies the latest published build from the workflow base with the `verify:` settings at that base, and routes `passed`, `failed`, `inconclusive`, `blocked`, `skipped`, `plan-failed`, `agent-error`, `invalid-candidate` or `branch-conflict`. Quota pauses the workflow.
- One verify record per workflow step, so later rounds rerun the frozen tests on the new build instead of writing new ones.
- A `failed` outcome becomes the workflow feedback: each failed scenario with its text and the observed failure, never the test source.
- Stage steps may set `maxRuns`. When a step is due again after it ran that many times, the workflow ends `budget-exhausted` and names the step.
- The built-in `feature` becomes spec → build → verify → review → archive. Failed scenarios go to a `repair` build step (`maxRuns: 2`) and back to verify; review fixes also verify again before the next review. `maxSteps` defaults to 10 instead of 6.
- `loopfab run` takes `--acceptance`. A workflow with a verify step is refused before any VM starts when no acceptance command is set, or when `loopfab/verify/<id>` already exists for a new run.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli/workflow`: verify steps, failed-scenario feedback, `maxRuns`, the new `feature` order and the new default budget.
- `cli/config`: verify steps and `maxRuns` in `workflows:`.

## Impact

- `apps/cli`: `workflow.ts`, `workflow-run.ts`, `command.ts`, `verify.ts` and their tests.
- `examples/full/.loopfab/config.yaml` documents the verify step kind, its outcomes, `maxRuns` and the new default.
- Users of the built-in `feature` workflow must set `verify.acceptance.command` or pass `--acceptance`.
