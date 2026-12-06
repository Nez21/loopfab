# cli/status Specification

## Purpose

Let a user see the runs recorded in their repository and the state, outcome and history of one run.

## Requirements

### Requirement: Show recorded runs

`loopfab status` SHALL list each recorded run of every stage with its stage, ID, status and outcome summary. `loopfab status <id>` SHALL show every stage's run with that ID: its status, base, checkpoint, checks and outcome, the Git commands that show its history and check output, and for a spec run its reviews and pending questions. An ID with no run in any stage SHALL exit 1.

#### Scenario: List runs

- **GIVEN** a paused build run `a` and a finished spec run `b`
- **WHEN** the user runs `loopfab status`
- **THEN** both runs are listed with their stages and statuses

#### Scenario: Pending questions

- **GIVEN** a spec run `a` paused with questions
- **WHEN** the user runs `loopfab status a`
- **THEN** the questions are shown

#### Scenario: Unknown run

- **WHEN** the user runs `loopfab status missing`
- **THEN** the command exits 1 and says no run is recorded
