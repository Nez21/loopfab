# Spec Delta

## MODIFIED Requirements

### Requirement: Record one telemetry entry per invocation

When `loopfab run`, `spec`, `build`, `review` or `verify` starts at least one stage for a work item, the CLI SHALL append one telemetry entry for that invocation to the work item's log after the command reaches a result, including failures, quota pauses and interrupts. The entry SHALL hold the command, the workflow when there is one, the base commit, the config digest, the start time, `durationMs`, the exit code and the outcome.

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

### Requirement: Record turns and checks in the entry

Each entry SHALL list every agent turn of the invocation with its stage, workflow step and turn label when known, model, start time, `durationMs`, outcome, and token usage when the turn reported one, and every check with its stage, step, name, `durationMs` and outcome. The config digest SHALL be the Git blob ID of `.loopfab/config.yaml` at the base commit, or null when the base has no config.

#### Scenario: Repaired build

- **WHEN** a build runs a turn, a failing check, a repair turn and a passing check
- **THEN** the entry lists two build turns and two checks in that order, the first check with outcome `failed`

#### Scenario: Parallel review turns

- **WHEN** a review runs two reviewer turns at the same time
- **THEN** the entry lists both turns, each with its own turn label and usage

#### Scenario: Stages with different models

- **WHEN** a workflow builds with `model-a` and reviews with `model-b`
- **THEN** each build turn in the entry has model `model-a` and each review turn has `model-b`

### Requirement: Show the telemetry of a work item

`loopfab stats <id>` SHALL show each invocation of the work item with its time, command, workflow, exit code and duration, then one line per stage and step with its models, turns, token totals, turn time, checks and check time, then the totals and every model and config digest seen. An ID without a log SHALL print `no telemetry recorded for <id>` and exit 1.

#### Scenario: Run with a repair

- **GIVEN** a `feature` run of `fix-widget` whose build step had two turns
- **WHEN** the user runs `loopfab stats fix-widget`
- **THEN** the `build` line of step `build` shows 2 turns with their token totals and turn time

#### Scenario: Unknown work item

- **WHEN** the user runs `loopfab stats missing`
- **THEN** the command prints `no telemetry recorded for missing` and exits 1

#### Scenario: Turns without usage

- **GIVEN** a work item whose turns reported no usage
- **WHEN** the user runs `loopfab stats <id>`
- **THEN** its token totals show as unknown, not as zero

#### Scenario: Compare models

- **GIVEN** a work item whose review step ran once with `model-a` and once with `model-b`
- **WHEN** the user runs `loopfab stats <id>`
- **THEN** the review line names both models
