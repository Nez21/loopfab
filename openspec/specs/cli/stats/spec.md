# cli/stats Specification

## Purpose

Record what each loopfab command spent on a work item, in turns, tokens and time, and show those records after the run so its cost can be compared across runs and configurations.

## Requirements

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

### Requirement: Keep run content out of telemetry

Telemetry entries SHALL hold only names, identifiers, times, counts and outcomes. They SHALL NOT hold prompts, agent messages, command lines, command output, issue text, file contents or secrets.

#### Scenario: Turn that ran commands

- **WHEN** a turn sends messages and runs commands
- **THEN** its telemetry entry lists the turn without any message text, command line or output

### Requirement: Keep the command result when telemetry fails

A telemetry append that fails SHALL print one warning on stderr naming the work item and SHALL NOT change the command's exit code or stdout. In JSON mode stdout SHALL stay JSON Lines.

#### Scenario: Telemetry ref cannot be written

- **GIVEN** the telemetry ref of `fix-widget` cannot be updated
- **WHEN** `loopfab build fix-widget.md` publishes
- **THEN** stderr shows a telemetry warning for `fix-widget` and the command exits 0

### Requirement: List recorded work items

`loopfab stats` SHALL list each work item that has a telemetry log, latest first, with its number of invocations and turns, its input, cached input and output token totals, the summed duration of its turns, the summed duration of its invocations, and the exit code of its latest invocation. With no logs it SHALL print `no telemetry recorded` and exit 0. Outside a Git repository it SHALL exit 2.

#### Scenario: Two work items

- **GIVEN** telemetry for `a`, last recorded today, and `b`, last recorded yesterday
- **WHEN** the user runs `loopfab stats`
- **THEN** `a` is listed before `b`, each with its totals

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

### Requirement: Print telemetry entries as JSON Lines

`loopfab stats <id> --json` SHALL print the work item's entries on stdout as JSON Lines in append order, one entry per line, and nothing else on stdout.

#### Scenario: Export for analysis

- **GIVEN** a work item with three entries
- **WHEN** the user runs `loopfab stats fix-widget --json`
- **THEN** stdout has three lines, each one JSON entry

### Requirement: Show zero tokens without agent turns

`loopfab stats` SHALL show token totals of zero where no agent turn ran, and SHALL show them as unknown only when turns ran and none reported usage.

#### Scenario: Archive step

- **GIVEN** a workflow run whose `archive` step ran one check and no agent turn
- **WHEN** the user runs `loopfab stats <id>`
- **THEN** its line shows `0 turns` with `in 0`, `cached 0` and `out 0`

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
