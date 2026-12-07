# Repair candidates that change existing tests

## Why

A build candidate that modifies, deletes or renames a test file present in the base ends the run as `gate-changed`. The outcome is final and the candidate is discarded, so one stray edit to an existing test throws away a whole agent turn. The first loopfab build of its own repository lost a 19-minute turn this way: the spec asked to exercise commands "with their existing CLI fixtures", the agent extended an existing test file, and the run ended before any check ran.

The agent can usually undo such an edit in seconds if it is told which files to restore.

## What Changes

- When the only gated paths of a candidate are existing tests, the station sends the agent a repair turn naming those files and asking it to restore them and put new tests in new files, instead of ending the run.
- These repairs share the `maxRepairs` budget with check repairs. When the budget is spent, the run still ends as `gate-changed`.
- Changes to manifests, lockfiles, workspace configuration, `.loopfab/` and a fixed spec folder stay final.
- The run record counts these repairs so a resumed run keeps the same budget.

## Capabilities

### Modified Capabilities

- `stations/build`: repair a candidate whose only gated paths are existing tests.

## Impact

- `packages/stations/build`: intake classifies gated paths; the run loop repairs changed tests; the journal records the repair count.
- No CLI, config or contract changes.
