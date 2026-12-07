## Why

The review station can review a published build in read-only VMs, but no command runs it, so a user can only preview the plan. The station has also never met the real Codex adapter or a real model.

## What Changes

- `loopfab review <id>` runs the review of `loopfab/build/<id>` from the build run's recorded base with the Codex agent, records it under `refs/loopfab/runs/review/<id>`, prints the anchored findings, and exits by outcome. `--preview` keeps printing the plan only.
- New `review.rounds` setting (default 2) and `--rounds` flag; the agent settings come from the same flags, environment and config as the other stages.
- `loopfab status` lists review runs and shows a review's groups, rounds and findings.
- An opt-in CLI smoke reviews a seeded bug with the real model.

## Capabilities

### Modified Capabilities

- `cli/review`: run the review, report findings, continue after quota.
- `cli/config`: `review.rounds`.
- `cli/status`: show review runs.

## Impact

- `apps/cli`: `review.ts`, `command.ts`, `status.ts`, `config.ts`, `settings.ts`, tests and smoke.
- `packages/stations/review`: exports a reader of the recorded review for status.
