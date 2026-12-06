# Resume paused and interrupted runs

## Why

A run that hits quota, crashes or is interrupted loses its workspace, its Codex conversation and its checks, and rerunning the issue starts from scratch or is refused. M3 makes runs survive: the next `loopfab run` on the same issue continues where the run stopped.

## What Changes

- The build station records each run in `RunState`: progress, every check's output, the last checkpoint commit and the agent session. It saves when the run starts, after every turn that leads to a repair, on quota and when the run finishes.
- On a rerun the station rebuilds the agent workspace from the checkpoint, restores the agent session and resends the pending prompt.
- `loopfab run` continues a paused or interrupted run from its recorded base, refuses a finished one and refuses an issue whose body changed. Reports live in the run ref instead of `<git-common-dir>/loopfab/runs/`.
- New `loopfab status [id]` lists runs or shows one.
- **BREAKING**: no report folder is written any more.

## Capabilities

### New Capabilities

- `cli/status`: show recorded runs.

### Modified Capabilities

- `stations/build`: record and resume runs.
- `cli/run`: continue, refuse and report through run state.

## Impact

- `packages/stations/build`, `apps/cli` (now depends on `@loopfab/state-gitref`).
- No new third-party dependencies.
