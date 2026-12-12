## Why

In the `led` and `large` tiers the review splits the change into groups that review in isolation. Nobody looks at the whole change: a grouping turn sorts files without saying what matters in them, a filter turn per group checks findings without seeing the others, and a separate aggregation turn clusters them afterwards. Problems between groups, such as a changed signature in one group and its callers in another, or a test in one group that no longer covers code in another, go unseen.

This change adds a lead reviewer, the second half of the review leader design that `add-review-effort` started. It plans the shards with a short brief for each, a fixed set of lenses reviews across the shards, and one judge turn checks and clusters every finding and gives an overall verdict.

## What Changes

- In `led` and `large`, a `review-lead` turn replaces the grouping turn. It returns shards of whole files, each with a brief that tells its reviewer what the change does there and what to check. The host accepts the shards only when they cover every reviewed file once and stay within a shard count and size cap; otherwise it falls back to directory groups without briefs.
- Each shard reviewer reads its brief. Reviewers never see the findings of other shards.
- Lenses review the whole change once after the shards, with the shard findings as already reported: `tests` when existing tests changed, `contracts` when there are two or more shards. Their findings are anchored in any reviewed file.
- One `review-judge` turn replaces the per-group filter turns and the aggregation turn. It may drop a finding only with a quoted proof under the existing filter rules, clusters the findings, and states whether the change is correct with a short explanation.
- `loopfab review` and `loopfab status` print the verdict and the lens groups.
- `solo` and `solo+` are unchanged.

## Capabilities

### Modified Capabilities

- `stations/review`: lead turn, shard briefs, lenses, judge turn and verdict in the `led` and `large` tiers.
- `cli/review`: verdict and lens groups in output and status.

## Impact

- `packages/stations/review`: new `lead.ts` and `judge.ts`; new record fields for briefs, lenses, the judge and the verdict; the grouping turn goes away.
- `apps/cli`: output and status lines.
