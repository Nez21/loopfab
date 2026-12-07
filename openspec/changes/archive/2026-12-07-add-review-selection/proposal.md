## Why

Code review (M4) should spend the model on judgement only. Which commits are reviewed, which files are read, which repository rules apply to each file, and how files are bundled into review groups are decisions the host can make on its own, the same way every time, and show the user before any agent runs.

## What Changes

- A new review station package plans a review with no agent: it freezes a base and a head commit, decides for every changed file whether it is reviewed or skipped and why, matches the repository's review rules to each reviewed file, and splits the reviewed files into groups.
- Review rules are Markdown files under `.loopfab/review/rules/`, read from the base commit. Each has frontmatter naming the paths it applies to. There are no built-in rules.
- `.loopfab/config.yaml` gains `review.include`, `review.exclude` and `review.maxFileLines`.
- `loopfab review <id> --preview` prints the plan for the published build of a work item: the build run's recorded base against the build branch.

## Capabilities

### New Capabilities

- `stations/review`: plan a review: scope, file selection, rules and groups.
- `cli/review`: preview the review of a built work item.

### Modified Capabilities

- `cli/config`: review selection settings.

## Impact

- New `packages/stations/review`, `apps/cli` (config schema, `review` command). No agent, sandbox or network is used.
