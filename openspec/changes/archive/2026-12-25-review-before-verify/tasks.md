## 1. Workflow

- [x] 1.1 Reorder `BUILT_IN_WORKFLOWS.feature` in `apps/cli/src/workflow.ts`: build `published` → review; review `clean`/`incomplete` → verify and `findings` → fix; fix → review; verify `passed`/`skipped`/`inconclusive` → archive, `failed` → repair, `plan-disputed` → clarify; repair (`maxRuns: 2`) → review; `maxSteps: 12`. Verify: update the expectations in `apps/cli/src/__tests__/workflow.test.ts` and `pnpm nx test cli` passes.
- [x] 1.2 Make `latestDisputes` in `apps/cli/src/workflow-run.ts` take the latest build step that kept disputes after the previous verify step. Verify: new workflow-run tests for a repair followed by a fix that keep the repair's disputes, and for disputes from before the previous verify step that are not passed on.

## 2. Workflow runs

- [x] 2.1 Update `apps/cli/src/__tests__/workflow-run.test.ts` and `workflow-events.test.ts` for the new `feature` order: a clean review goes to verify, findings loop fix ↔ review with no verify in between, a failed verify goes repair → review → verify, and the step budget ends at 12. Verify: `pnpm nx test cli` passes.
- [x] 2.2 Run `pnpm check` on the whole workspace. Verify: it exits 0.

## 3. Docs

- [x] 3.1 Add a **Breaking** entry under `## Unreleased` in `CHANGELOG.md` with the new order, `maxSteps: 12`, and the migration to keep the old order. Verify: the entry names both.
- [x] 3.2 Update the `feature` description in the `workflows:` comment of `examples/full/.loopfab/config.yaml`. Verify: `apps/cli/src/__tests__/examples.test.ts` passes.
