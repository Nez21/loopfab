## Why

Changing a model, a prompt or a workflow is a guess today. `loopfab stats` and `loopfab score` describe single runs of different issues, so they cannot say which configuration does better on the same work, or what it costs.

## What Changes

- A benchmark suite is `.loopfab/benchmarks/<suite>/suite.yaml`: a workflow, named configurations, the number of trials, scorers and a token limit. A configuration is a set of changes to `.loopfab/config.yaml`.
- A task is `.loopfab/benchmarks/<suite>/tasks/<task>.md`: the issue text, the commit to start from, and a check that decides whether the task is solved. The check can add test files from another commit, which the agent never sees.
- `loopfab bench <suite>` runs every configuration on every task in a temporary repository, checks and scores the result, and stores it. It stops at the token limit; a later call runs only the missing trials.
- `loopfab bench <suite> --plan` prints what would run and `--report` prints the stored comparison. Neither starts a VM.

## Capabilities

### New Capabilities

- `cli/benchmarks`: suites, tasks, trials, the token limit and the comparison.
- `runs/benchmarks`: durable storage of trial results.

### Modified Capabilities

None.

## Impact

- `packages/contracts`, `packages/adapters/state-gitref`: a `Benchmarks` log next to `Scores`.
- `apps/cli`: the `bench` command. Workflow runs, scoring and script steps are reused.
- No change for repositories without `.loopfab/benchmarks/`.
