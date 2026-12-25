## Why

The built-in `feature` workflow verifies each build before its review, and a build fixed after review findings goes back through verify before the next review. Every fix round therefore pays for the acceptance VMs, the regression run and the conformance turn, although the fix only answers review findings. In the second self-hosted feature run the step budget ran out in this fix loop. Reviewing first keeps fix rounds to fix and review, and verify runs on code that review has already cleared, so it is the last stage before archive.

## What Changes

- **BREAKING:** the built-in `feature` workflow runs spec → build → review → verify → archive.
  - `review`: `clean` and `incomplete` go to `verify`; `findings` go to `fix`.
  - `fix` (build, feedback) returns to `review`.
  - `verify`: `passed`, `skipped` and `inconclusive` go to `archive`; `failed` goes to `repair`; `plan-disputed` goes to `clarify`.
  - `repair` (build, feedback, `maxRuns: 2`) returns to `review`, so no repaired code is archived without a review.
  - `clarify` and `revise` still return to `build`.
- The built-in `feature` workflow sets `maxSteps: 12`. The default for workflows that omit `maxSteps` stays 10.
- A verify step receives the disputes of the latest build step since the previous verify step that recorded disputes, not only those of the latest build step. A `repair` that disputes a scenario keeps its disputes when a `fix` runs between it and the next verify.
- The `fix` workflow does not change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli/workflow`: the order and routes of the built-in `feature` workflow, its step budget, and which build step's disputes a verify step receives.

## Impact

- `apps/cli/src/workflow.ts`: `BUILT_IN_WORKFLOWS.feature`.
- `apps/cli/src/workflow-run.ts`: `latestDisputes`.
- `apps/cli` tests: workflow, workflow-run and workflow-events tests that assume verify before review.
- Docs: CHANGELOG (breaking), the `workflows:` comment in `examples/full/.loopfab/config.yaml`.
- A config that defines its own `feature` workflow is not affected.
