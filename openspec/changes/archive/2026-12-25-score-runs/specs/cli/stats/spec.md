# Spec Delta

## ADDED Requirements

### Requirement: Show the scores of a work item

`loopfab stats <id>` SHALL show the stored scores of the work item, one line for each scorer, scorer version, model and scored commit, in the order they were first stored. Each line SHALL hold the number of scores, their mean, how many passed, and the latest label. Without scores it SHALL print no such section. `--json` SHALL keep printing only telemetry entries.

#### Scenario: Scored three times

- **GIVEN** the scorer `scope` gave 1, 1 and 0.5 for the same commit, with the same rubric and model
- **WHEN** the user runs `loopfab stats <id>`
- **THEN** the output has one `scope` line with 3 scores and mean 0.83

#### Scenario: Rubric changed

- **GIVEN** `scope` was changed between two scores of the same commit
- **WHEN** the user runs `loopfab stats <id>`
- **THEN** the output has two `scope` lines

#### Scenario: Never scored

- **WHEN** the work item has telemetry and no scores
- **THEN** the output has no `scores` section

## MODIFIED Requirements

### Requirement: Record one telemetry entry per invocation

When `loopfab run`, `spec`, `build`, `review`, `verify` or `score` starts at least one stage for a work item, the CLI SHALL append one telemetry entry for that invocation to the work item's log after the command reaches a result, including failures, quota pauses and interrupts. The entry SHALL hold the command, the workflow when there is one, the base commit, the config digest, the start time, `durationMs`, the exit code and the outcome.

#### Scenario: Finished workflow run

- **WHEN** `loopfab run feature fix-widget.md` ends `done` with exit 0
- **THEN** the log of `fix-widget` gains one entry with command `run`, workflow `feature`, the base commit, exit code 0 and outcome `succeeded`

#### Scenario: Quota pause and continue

- **GIVEN** a `loopfab build` of `fix-widget` paused on quota
- **WHEN** the user runs the same command again and the build publishes
- **THEN** the log of `fix-widget` holds two entries, the first with the quota exit code

#### Scenario: Nothing started

- **WHEN** `loopfab build` refuses an issue file before any stage starts
- **THEN** no telemetry entry is appended

#### Scenario: Scoring a run

- **WHEN** `loopfab score fix-widget` judges with two scorers
- **THEN** the log of `fix-widget` gains one entry with command `score` and two turns, each with stage `score` and the scorer as its step
