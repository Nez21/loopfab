# runs/gitref Specification

## Purpose

Store run state in the repository itself as commits on `refs/loopfab/runs/<id>`, so each run's history is a Git log and its checkpoint stays reachable.

## Requirements

### Requirement: Store runs as commits on run refs

The adapter SHALL store each save of run `<id>` as a commit on `refs/loopfab/runs/<id>` whose parent is the previous save, whose tree holds `run.json` and the run's files under `files/`, and SHALL point `refs/loopfab/checkpoints/<id>` at the checkpoint commit, or delete it when there is none, in the same ref transaction. It SHALL run host Git without hooks, system or global config.

#### Scenario: Checkpoint kept reachable

- **WHEN** a run is saved with checkpoint commit `C`
- **THEN** `refs/loopfab/checkpoints/<id>` points at `C` and `refs/loopfab/runs/<id>` at the new save

#### Scenario: Run history

- **WHEN** a run is saved three times
- **THEN** the run ref's first-parent history holds three commits, newest first

### Requirement: Reject unsafe run input

The adapter SHALL fail with `RunStateError` before writing when a run ID is not a work item ID, a file path is not a normalized relative path, or the checkpoint is not a commit in the repository.

#### Scenario: Path escapes the files folder

- **WHEN** a caller saves a file at `../run.json`
- **THEN** the save fails with `RunStateError` and the run ref is unchanged
