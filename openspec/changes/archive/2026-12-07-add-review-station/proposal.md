## Why

`planReview` decides what a review covers, but nothing reviews yet. The station that runs the reviewers is the core of M4: Codex judges each file group in its own read-only VM, and the host keeps everything it can check itself: grouping limits, anchors, duplicates and coverage.

## What Changes

- `runReview` in `@loopfab/review` plans the review, groups the files, reviews each group in fresh read-only microVMs and returns `clean`, `findings`, `incomplete` or `quota`.
- With four or more reviewed files, one grouping turn proposes groups; the host validates them and falls back to directory grouping.
- Each group gets up to `rounds` independent Codex turns. Each turn sees the group's diff, its rules and the findings confirmed so far, and writes a JSON report.
- The host anchors every finding to a changed line of the head commit by quoting code, drops findings it cannot anchor, and removes duplicates.
- The review is recorded under the `review` stage: a quota pause or interruption resumes with the groups already reviewed.
- No CLI change; `loopfab review <id>` runs the station in add-review-cli.

## Capabilities

### New Capabilities

### Modified Capabilities

- `stations/review`: group with the model, review groups in read-only VMs, anchor and deduplicate findings, record and resume reviews.

## Impact

- `packages/stations/review`: new modules for grouping turns, group reviews, anchoring and the record; depends on `@loopfab/contracts` and `@loopfab/sandbox` in addition to `@loopfab/attempt`.
- Opt-in smoke test against real microVMs and a real model.
