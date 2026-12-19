## Why

When a change removes or renames a requirement, or drops a scenario from a modified one, the earlier acceptance tests for those scenarios still sit under the acceptance paths. Verify reruns them on head, they fail, and they are reported as regressions, so the verify loop fails and stalls. In this repository `pnpm check` also runs them, and the build can't delete them because acceptance tests are protected, so a change that removes behaviour can't pass its own build check.

## What Changes

- The OpenSpec adapter also lists the scenarios a change removes, read from the main spec of each capability the change touches, with the operation `removed`.
- Verify retires the tokens of removed scenarios that are not in the plan. Each earlier acceptance file that names a retired token is a retired file: the host removes it from the trees it tests and publishes, and records it. The verify prompt lists the retired files so the agent can write still-valid cases again in new files.
- A change with no plan items but with retired files verifies with no agent turn: verify publishes head without the retired files, reruns the earlier tests and passes when nothing regresses.
- The archive step removes the retired files in the tests commit, and refuses one whose content changed since verify.
- `loopfab verify` and the archive step summary show the retired files.
- This repository's package test scripts stop running the acceptance folders; the verify regression rerun covers them.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `spec-frameworks/openspec`: list removed scenarios.
- `stations/verify`: retired tokens and files, the removal-only path, the earlier-test rerun.
- `stations/archive`: remove retired files when merging tests.
- `cli/workflow`: pass the retired files to the archive step.
- `cli/verify`: print retired files.

## Impact

- `packages/contracts` (`SpecScenario.operation` gains `removed`), `packages/adapters/spec-egm-openspec`, `packages/stations/verify`, `packages/stations/archive`, `apps/cli`.
- Package `test` scripts in this repository exclude `**/__tests__/acceptance/**`.
