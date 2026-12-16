## Why

Acceptance tests live only on `loopfab/verify/<id>`, so they're lost once the change merges. A later change can't rerun earlier scenarios to catch a regression, and nothing in the repository shows which scenarios have tests. Merging the tests with the change keeps them, and lets a later verify step run the whole suite.

## What Changes

- The archive station takes the tests of a passed verify step: the tests commit and the files it added.
- After the archive commit, or on the build commit when there's no change folder, the station adds those files to the build branch in a second commit with the `tests` commit message.
- A file already on the branch with the same content is skipped. A file with different content ends the station `invalid-candidate` with that path, and the branch is unchanged.
- The station ends `archived` when it moved the branch, and `skipped` only when there was neither a change folder nor a test file to add. `archived` reports how many test files were merged.
- A workflow's archive step passes the tests of the latest verify step when that step ended `passed`.
- This repository protects its acceptance test folder from builds with `build.protected`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `stations/archive`: merges acceptance tests and adjusts when it ends `skipped`.
- `cli/workflow`: the archive step passes a passed verify step's tests.

## Impact

- `packages/stations/archive`: input, outcome and tests.
- `apps/cli/src/workflow-run.ts`: loads the latest verify record for the archive step.
- `.loopfab/config.yaml`: `build.protected` gains `**/__tests__/acceptance/**`.
- Running the whole suite in later verify steps is a separate change.
