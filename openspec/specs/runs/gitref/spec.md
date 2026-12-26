# runs/gitref Specification

## Purpose

Store run state in the repository itself as commits on `refs/loopfab/runs/<id>`, so each run's history is a Git log and its checkpoint stays reachable.

## Requirements

### Requirement: Store runs as commits on run refs

The adapter SHALL store each save of run `<id>` of its stage as a commit on `refs/loopfab/runs/<stage>/<id>` whose parent is the previous save, whose tree holds `run.json` and the run's files under `files/`, and SHALL point `refs/loopfab/checkpoints/<stage>/<id>` at the checkpoint commit, or delete it when there is none, in the same ref transaction. It SHALL run host Git without hooks, system or global config.

#### Scenario: Checkpoint kept reachable

- **WHEN** a `build` run is saved with checkpoint commit `C`
- **THEN** `refs/loopfab/checkpoints/build/<id>` points at `C` and `refs/loopfab/runs/build/<id>` at the new save

#### Scenario: Run history

- **WHEN** a run is saved three times
- **THEN** the run ref's first-parent history holds three commits, newest first

### Requirement: Reject unsafe run input

The adapter SHALL fail with `RunStateError` before writing when a run ID is not a work item ID, a file path is not a normalized relative path, or the checkpoint is not a commit in the repository.

#### Scenario: Path escapes the files folder

- **WHEN** a caller saves a file at `../run.json`
- **THEN** the save fails with `RunStateError` and the run ref is unchanged

### Requirement: Keep each stage's runs apart

The adapter SHALL be created for one stage whose name follows the work item ID syntax, and its loads and lists SHALL see only that stage's runs.

#### Scenario: Stages are separate

- **GIVEN** a `spec` run `a`
- **WHEN** the `build` store loads `a` or lists runs
- **THEN** it finds no run

#### Scenario: Invalid stage

- **WHEN** the adapter is created for stage `../x`
- **THEN** every operation fails with `RunStateError` and no ref changes

### Requirement: Store telemetry logs on telemetry refs

The adapter SHALL store each append to the log of work item `<id>` as a commit on `refs/loopfab/telemetry/<id>` whose parent is the previous append and whose tree holds `telemetry.jsonl` with one entry per line. Telemetry refs SHALL stay outside `refs/loopfab/runs/` and `refs/loopfab/checkpoints/`. It SHALL run host Git without hooks, system or global config.

#### Scenario: Log history

- **WHEN** two entries are appended to `fix-widget`
- **THEN** `refs/loopfab/telemetry/fix-widget` has two first-parent commits and its `telemetry.jsonl` has two lines

#### Scenario: Run listings stay apart

- **GIVEN** a telemetry log for `fix-widget` and no runs
- **WHEN** the `build` run store lists runs
- **THEN** it finds no run

### Requirement: Retry a telemetry append that lost a race

The adapter SHALL move a telemetry ref with compare-and-swap on the commit it read, and when another append moved the ref first it SHALL retry from the new head, a bounded number of times, before failing with `TelemetryError`.

#### Scenario: Lost race

- **GIVEN** another process moves `refs/loopfab/telemetry/fix-widget` between the read and the update
- **WHEN** an append runs
- **THEN** it retries on the new head and both entries are kept

### Requirement: Load every run that was saved

The adapter SHALL load each run it saved, with every file unchanged, whatever the total size of its files. It SHALL take the sizes to read from the stored tree and not from a fixed limit.

#### Scenario: Run with a large session

- **GIVEN** a paused run saved with a session file of 64 MiB and a 1 MiB check output
- **WHEN** the run is loaded
- **THEN** both files are returned with the same bytes
