## Why

The evidence packet's loop log counts what loopfab did, but not what people did around it. A commit someone adds to `loopfab/build/<id>` after the run, or a branch someone moves while the run writes to it, is an intervention: the run did not finish the work on its own. The blueprint lists this as the last missing loop-failure count for M8.

## What Changes

- The packet header gains `outside commits: N`: the commits on the build branch after the latest commit the run recorded. It says `branch missing` when the branch is gone and `branch rewritten` when the recorded commit is no longer in the branch's history.
- `## Loop` gains `branch conflicts: N`: steps that ended `branch-conflict` because a branch moved under them.

## Capabilities

### Modified Capabilities

- `cli/evidence`: count commits made outside loopfab and branch conflicts.

## Impact

- `apps/cli/src/evidence.ts` and its tests. No record format changes.
