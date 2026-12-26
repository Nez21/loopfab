# Proposal

## Why

Two workflow results are wrong today. After `clarify` revises the spec, the next build does all its work and then always ends `branch-conflict`, because it tries to create a build branch that already exists. And when a change breaks an earlier acceptance test file so badly that it no longer loads, verify still reports `passed`, because the runner's failing case carries no scenario token and is ignored.

## What Changes

- A build that starts over in a workflow (after `clarify`, or any second build step without `feedback`) replaces the workflow's own latest build on `loopfab/build/<id>`. A branch moved by anyone else still ends `branch-conflict`.
- A failing case without a token in the earlier tests' run is a regression, named after the case. This also covers failing tests without a token that match the acceptance paths.
- On a frozen rerun, a scenario whose test ran in an earlier round and has no case now is `fail`, not `missing`. Today it ends `inconclusive`, which `feature` archives.
- Verify remembers the acceptance test commit it published when the spec changes, so a quota pause after `clarify` no longer ends `branch-conflict`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `stations/build`: a build can replace a named earlier build.
- `stations/verify`: cases without a token count in the earlier tests' run; scenarios that lose their case on a frozen rerun fail; the published commit survives a new plan.
- `cli/workflow`: a build step without feedback replaces the workflow's latest build.

## Impact

- `packages/stations/build` (`BuildInput`), `packages/stations/verify` (`junit.ts`, `run.ts`, `verdict.ts`, `station.ts`), `apps/cli/src/workflow-run.ts` and `CHANGELOG.md`.
- Repositories with already failing tests without a token under `verify.acceptance.paths` now end `failed` instead of `passed`.
- No new configuration and no change to stored record formats.
