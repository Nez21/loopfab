## Why

Large reviews repeat one cause many times. Groups review in isolation, so a single design flaw shows up as several findings across files, and the host's dedupe only merges findings with the same path, category and overlapping lines. Reviews of the agent-events build returned 26 to 49 findings per round; each round had to be boiled down by hand to about 15 root causes before the fix build could use them, and several findings turned out to conflict with the spec change rather than the code.

## What Changes

- After the groups, the filter and the conformance turn, a review with more than 10 kept findings runs one aggregation turn in a fresh read-only VM.
- The turn groups every kept finding into clusters with a title, a cause, a fix direction and an optional flag that the cluster conflicts with the spec change. It cannot add, drop or reword findings, and it does not set severities.
- The host accepts the clusters only if every finding appears in exactly one cluster. A cluster's severity is the highest severity of its members.
- An invalid or missing report, or a failed turn, keeps the plain finding list; the review is not incomplete. Quota pauses the review and a rerun runs only the aggregation.
- `loopfab review` output, `loopfab status` and the feedback a workflow sends to the next build list clusters, with their member findings under each.

## Capabilities

### Modified Capabilities

- `stations/review`: aggregate many findings into clusters.
- `cli/review`: report clusters.
- `cli/status`: show clusters of a review.
- `cli/workflow`: send clusters to the build.

## Impact

- `packages/stations/review`: new `aggregation.ts`, record field `aggregation`, summary field `clusters`.
- `apps/cli`: review output, status and workflow feedback.
