## Why

A code review of a published build can only be answered inside a workflow, where a `feedback: true` build step builds on the latest build commit. A build run outside a workflow ends finished, and `loopfab build` refuses to run the same work item again, so review findings on a standalone build have no way back to an agent.

## What Changes

- `loopfab build <issue|change> --feedback <file>` builds on the published `loopfab/build/<id>` with the file's text added to the prompt, and moves the branch forward when it publishes (a revision).
- Each feedback build is its own numbered run, recorded under `refs/loopfab/runs/build-feedback-<n>/<id>`. Rerunning with the same feedback continues an unfinished round; a finished round makes the next one start.
- `loopfab status <id>` shows the feedback rounds after the build.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli/build`: build again on a published build from feedback.
- `cli/status`: show feedback builds.

## Impact

`apps/cli` only: `command.ts`, `preflight.ts`, `run.ts`, `status.ts`, `request.ts`, tests, `AGENTS.md`, `CHANGELOG.md`. The build station already supports revisions.
