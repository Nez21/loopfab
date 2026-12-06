# runs/state Specification

## Purpose

Keep each run's status, checkpoint and report files so a run can pause and continue, with compare-and-swap saves so two processes cannot both advance the same run.

## Requirements

### Requirement: Save runs with compare-and-swap

The `RunState` service SHALL load a run by work item ID, returning its status, optional checkpoint commit, files and an opaque revision, or nothing when the run does not exist. Saving SHALL take the revision the caller loaded, or none for a new run, and SHALL fail with `RunConflict` without changing anything when the stored revision differs.

#### Scenario: Two writers

- **GIVEN** two callers loaded the same revision of run `fix-widget`
- **WHEN** both save
- **THEN** the first save succeeds and the second fails with `RunConflict`

#### Scenario: New run already exists

- **WHEN** a caller saves run `fix-widget` with no revision and the run exists
- **THEN** the save fails with `RunConflict`

### Requirement: List runs with their status

The service SHALL list every stored run with its ID, status and revision.

#### Scenario: Paused and finished runs

- **GIVEN** run `a` is paused and run `b` is finished
- **WHEN** a caller lists runs
- **THEN** it receives both with those statuses
