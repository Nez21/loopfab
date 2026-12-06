# Proposal: Add run state

## Why

A run ends with the CLI process. Quota, a crash or Ctrl-C loses everything the run learned, and a rerun cannot tell a paused run from a finished one. M3 makes runs survive; the first step is somewhere durable to keep a run's progress.

## What Changes

- `@loopfab/contracts` gains a provider-neutral `RunState` service: load a run, save the next version of it with compare-and-swap, and list runs. A saved run is a status, an optional checkpoint commit kept reachable, and a set of files.
- `@loopfab/contracts/testing` gains an in-memory `RunState` with the same semantics.
- New `@loopfab/state-gitref` stores each run as a commit chain on `refs/loopfab/runs/<id>` in the user's repository and keeps the checkpoint on `refs/loopfab/checkpoints/<id>`, both updated in one ref transaction.

## Capabilities

- `runs/state` (new): the run state contract.
- `runs/gitref` (new): the Git ref adapter.

## Impact

- New package `packages/adapters/state-gitref` (`type:adapter`), depending on `@loopfab/contracts` and `effect`. No new third-party dependency; it runs host `git`.
- Nothing uses the service yet; `add-run-resume` wires it into the build station and CLI.
