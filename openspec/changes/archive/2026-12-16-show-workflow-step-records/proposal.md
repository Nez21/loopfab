## Why

`loopfab status <id>` on a workflow run prints the stage record of each spec and build step, but not of verify and review steps. In the first feature trial, the scenario verdicts and the review findings could only be read from the run refs by hand.

## What Changes

- For a workflow run, `loopfab status <id>` prints the record of each verify and review step under its step heading, the same way it prints spec and build steps.
- The history command of a verify or review record names the step's run namespace, such as `refs/loopfab/runs/feature-verify/<id>`, instead of the standalone stage's.

## Capabilities

### Modified Capabilities

- `cli/status`: workflow runs show verify and review step records.

## Impact

`apps/cli/src/status.ts`, the status-line helpers in `apps/cli/src/review.ts` and `apps/cli/src/verify.ts`, workflow status tests and CHANGELOG.
