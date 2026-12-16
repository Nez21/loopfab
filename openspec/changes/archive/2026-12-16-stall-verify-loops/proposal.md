## Why

In `feature` and `fix`, a failed verify step sends its failures to a repair build, and the next verify step checks that build. When the builder isn't making progress, this loop keeps spending steps until `maxRuns` or `maxSteps` runs out, and the end says only `budget-exhausted`. Stopping as soon as a repair doesn't reduce the failures saves those steps and names the real cause.

## What Changes

- Each verify step record keeps its failing count: the scenarios with verdict `fail` plus the regressions. Outcomes other than `failed` count as 0.
- When a verify step ends `failed` and the workflow's previous verify step also ended `failed` with a failing count no higher, the workflow ends `stalled` and exits 4. The note names both counts.
- `loopfab status` shows `end: stalled` and each verify step's failing count.

Out of scope: stalling on one scenario that fails again after a build said it fixed it. That needs the builder to claim fixes, which comes with disputes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli/workflow`: ends a verify loop that isn't making progress as `stalled`.

## Impact

- `apps/cli/src/workflow-run.ts` and its tests.
- CHANGELOG.
