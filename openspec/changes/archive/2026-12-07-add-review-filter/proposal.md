## Why

Every anchored finding is reported today. Reviewers favour recall, so some findings are wrong: the bug they describe is already handled by a guard, a check or a caller the reviewer didn't read. Once review findings feed the build automatically, each false positive costs a build turn. Open Code Review cuts these with a filter pass that may only drop a finding on stated grounds; loopfab can go further and check the grounds on the host.

## What Changes

- After a group's review rounds, one filter turn per group with findings reads the findings and the code in a fresh read-only VM and may propose to drop findings, each with a verbatim quote of the code that disproves it and a reason.
- The host accepts a drop only when the quote matches consecutive lines of a file at the reviewed commit and the finding is not protected (`critical` severity or `security` category). Rejected proposals keep their finding.
- A filter that fails, writes no usable report or hits a timeout keeps every finding; quota pauses the review and a rerun repeats only the filter.
- The review outcome lists dropped findings with their reasons and evidence; `loopfab review` prints how many were dropped and `loopfab status` shows them.

## Capabilities

### New Capabilities

### Modified Capabilities

- `stations/review`: filter findings disproved by the code.
- `cli/review`: report filtered findings.
- `cli/status`: show filtered findings of a review.

## Impact

- `packages/stations/review`: filter turn, evidence check, record field, summary.
- `apps/cli`: review output and status lines.
- Recorded reviews stay readable: the filter is an optional field of each group.
