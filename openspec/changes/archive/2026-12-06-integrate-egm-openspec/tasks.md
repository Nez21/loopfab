# Tasks

## 1. Adapter rename and draft policy

- [x] 1.1 After `share-agent-interview`, rename the directory and package to `spec-egm-openspec`; migrate the lockfile importer, package docs and any live references without an alias. Verify the adapter tests run under `@loopfab/spec-egm-openspec`.
- [x] 1.2 Add an optional review policy and thin Elephant and Goldfish wrappers around upstream OpenSpec and EGM skills. Provision pinned skills, personas and standards alongside the OpenSpec CLI in the guest image. Test the native OpenSpec artifact and review lens mapping and offline skill access.

## 2. Spec station review

- [x] 2.1 Run both reviewers in fresh, isolated sessions against the validated candidate and record their reports with the candidate identity and reviewer. Test isolation from planner history and reviewer edits, and verify a missing report is not a pass.
- [x] 2.2 Route actionable findings to the same planner and use the shared interview for scope decisions. Test revalidation and fresh review after repairs, blocked publication when decisions or findings remain unresolved, and no requirement for review when the adapter does not request it.
- [x] 2.3 Publish the reviewed revision without marking it approved or applying or archiving it. Test the published tree and revision, and document the user-facing workflow in the changelog.

- [x] 2.4 Pause on reviewer quota and resume the review of the same revision without a planner turn; end with the agent error on other reviewer turn failures; fail the stage when the reviewer VM fails. Verify with review tests for each case.

## 3. Integration checks

- [x] 3.1 Exercise the renamed adapter and spec station together with the opt-in guest smoke path, then run `openspec validate integrate-egm-openspec --strict` and `pnpm check`.

## Workflow follow-up

- Verify the implementation against both spec deltas, then archive this change to update the main specs.
