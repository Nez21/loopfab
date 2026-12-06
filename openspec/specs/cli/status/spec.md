# cli/status Specification

## Purpose

Let a user see the runs recorded in their repository and the state, outcome and history of one run.

## Requirements

### Requirement: Show recorded runs

`loopfab status` SHALL list each recorded run with its status and outcome summary. `loopfab status <id>` SHALL show the run's status, base, checkpoint, checks and outcome, and the Git commands that show its history and check output. An unknown ID SHALL exit 1.

#### Scenario: List runs

- **GIVEN** a paused run `a` and a finished run `b`
- **WHEN** the user runs `loopfab status`
- **THEN** both runs are listed with their statuses

#### Scenario: Unknown run

- **WHEN** the user runs `loopfab status missing`
- **THEN** the command exits 1 and says no run is recorded
