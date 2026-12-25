## Context

`BUILT_IN_WORKFLOWS.feature` in `apps/cli/src/workflow.ts` routes build → verify → review, and both `repair` and `fix` return to verify. It sets no `maxSteps`, so it gets `DEFAULT_MAX_STEPS` (10). A verify step takes the disputes text of the latest build step (`latestDisputes` in `apps/cli/src/workflow-run.ts`). Before this change that build was always the one routed into verify, so it held the disputes.

## Goals / Non-Goals

**Goals:**

- Change only the built-in `feature` graph and the dispute lookup it now needs.

**Non-Goals:**

- No change to the `fix` workflow, to `DEFAULT_MAX_STEPS`, to the stations, or to how a review or verify step picks its commits.
- No new workflow field to say which steps a repair must pass through.

## Decisions

- **`repair` returns to review, not to verify.** Otherwise a repair diff could reach archive without any review. Going straight to verify saves a review turn, but it would make the review gate depend on which failure happened first.
- **`maxSteps: 12` on the built-in `feature` only.** The happy path still uses 4 stage runs. One fix round adds 2 and one repair round adds 3, so a run with one of each uses 9. A repair whose code also draws review findings uses 11. Raising `DEFAULT_MAX_STEPS` instead would silently change every user-defined workflow.
- **Disputes come from the latest build since the previous verify that kept some.** With review in between, the build right before verify can be a `fix` that answers review findings and writes no disputes file. The `fix` is built on the repair's commit, so the repair's disputes still describe the code that verify runs. Builds before the previous verify step are excluded because that verify already ruled on their disputes. The verify step being started is not part of the lookup.
- **`stalled` needs no change.** It compares the failing counts of the two latest verify steps, and review and fix steps between them do not affect it.

## Risks / Trade-offs

- [A build with wrong behaviour is reviewed before verify finds the failure, so review effort is spent on code a repair rewrites] → This is accepted. Fix rounds, which in self-hosted runs were the loop that ran out of budget, no longer pay for verify. Run telemetry can show later whether verify failures or review findings are more common.
- [Users who relied on the old order get the new one silently] → Marked **BREAKING** in the CHANGELOG, with the migration (define `feature` in `.loopfab/config.yaml`).
- [A `fix` build changes code that a repair disputed, and verify still applies the repair's disputes] → The dispute ruling runs on the scenario, the test source and the runner output of the current verify run, so a stale dispute is ruled `code-wrong` (the default when unsure). It does not hide a failure.
