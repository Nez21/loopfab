## Why

A workflow publishes a build of a spec change, but the change folder stays open: its deltas are never merged into the specs, so the next spec run reads stale behaviour. Archiving is deterministic tooling, not agent work, and it belongs on the same branch as the code so that one merge carries both.

## What Changes

- The spec port describes how to archive a change: a command, the change folder, and the path prefixes the command may change.
- A new archive station runs that command with no agent in a fresh offline VM on the latest build commit, checks that only allowed paths changed and that the change folder is gone, and moves the build branch forward to the archive commit.
- The OpenSpec adapter's command refuses a change with unfinished tasks, runs `openspec archive <id> --yes`, then validates the specs strictly.
- A workflow step may be `{ tool: archive }` with outcomes `archived`, `skipped` (the build commit has no change folder), `archive-failed`, `invalid-candidate` and `branch-conflict`. Tool steps do not count against `maxSteps`.
- Built-in `feature` and `fix` archive after a published build; `fix` treats `skipped` as done.

## Capabilities

### New Capabilities

- `stations/archive`: archive a built change on its build branch.

### Modified Capabilities

- `spec-frameworks/draft`: describe how to archive a change.
- `spec-frameworks/openspec`: archive an OpenSpec change.
- `cli/workflow`: archive steps and the built-in workflows.
- `cli/config`: declare archive steps.

## Impact

- `packages/contracts` (`Spec.archive`), `packages/adapters/spec-egm-openspec`, new `packages/stations/archive`, `packages/attempt` (commit helpers take only what they use), `apps/cli` workflow schema, runner and output.
