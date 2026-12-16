## Why

Archive now merges each change's acceptance tests into the repository, but verify only runs the tests it writes for the current change. A build that breaks a scenario from an earlier change passes verify unless the repository's own check happens to run those tests. Rerunning the merged tests on head catches that regression in any repository.

## What Changes

- After the head run, verify runs the earlier acceptance tests in one more offline VM on head: the files in the head tree under the acceptance paths that the candidate didn't add. The run uses the head tree's dependency delta like the head run.
- A failed or errored case whose token isn't in the plan is a regression. A token in the plan is left to the plan's own test, since the change adds or replaces that scenario.
- Any regression makes the outcome `failed`, and the outcome lists each regression with its token and failure message. A regression run without readable results makes a `passed` or `inconclusive` outcome `blocked`.
- A frozen rerun on a new build also reruns the earlier tests.
- `loopfab verify` and `loopfab status` print regressions, and the summary counts them.
- A workflow sends regressions to the build with the failed scenarios.

Out of scope: running earlier tests on base, and retiring tests of scenarios a change removes or renames. Such a test fails as a regression until someone edits it.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `stations/verify`: reruns earlier acceptance tests on head and reports regressions.
- `cli/verify`: prints regressions.
- `cli/workflow`: sends regressions to the build.

## Impact

- `packages/stations/verify`: `run.ts`, `verdict.ts`, `journal.ts`, `model.ts`, `station.ts` and tests.
- `apps/cli/src/verify.ts` and its tests.
