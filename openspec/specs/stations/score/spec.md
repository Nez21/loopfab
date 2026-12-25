# stations/score Specification

## Purpose

Judge one finished change, or how a stage of the run worked, against one rubric with an agent that did not take part in the run, and report the label it chose. The station never changes the repository.

## Requirements

### Requirement: Judge a change against a rubric

The score station SHALL run one agent turn in a fresh VM per rubric. The agent SHALL get the rubric, every label with its description, the repository at the scored commit, the diff from the base with the list of changed files, and the issue text and spec change folder when they are given. When the diff is over 1 MiB the station SHALL give only the file list and say so. The station SHALL NOT change any branch.

#### Scenario: Change with a spec

- **WHEN** the input names a spec change folder and an issue
- **THEN** the prompt names the folder and the file that holds the issue text

#### Scenario: Two rubrics

- **WHEN** a caller scores the same commit with two rubrics
- **THEN** each turn runs in its own VM and sees only its own rubric

### Requirement: Judge the turns of a stage

When the input holds transcripts, the station SHALL give them to the judge as read-only files, one per turn in order, and the prompt SHALL say which stage they come from. Without transcripts in the input the prompt SHALL NOT mention any.

#### Scenario: Build turns

- **WHEN** the input holds two transcripts of the `build` stage
- **THEN** the judge can read both files, and the prompt names the `build` stage

### Requirement: Hide scores from the judge

The prompt SHALL NOT hold the numeric scores of the labels or the passing score, so the judge picks a label by its description.

#### Scenario: Prompt content

- **WHEN** a rubric has the label `minimal` with score 1
- **THEN** the prompt holds `minimal` and its description, and no score

### Requirement: Accept only a declared label

The station SHALL end `scored` with the label and reason when the agent reports exactly one declared label and a non-empty reason of at most 4000 characters. It SHALL end `not-scored` with reason `report` when the report is missing or invalid, and `agent` when the turn fails. Quota SHALL end `quota`. A VM that cannot be created SHALL be a station failure.

#### Scenario: Unknown label

- **WHEN** the agent reports a label that the rubric does not declare
- **THEN** the station ends `not-scored` with reason `report`

#### Scenario: No report

- **WHEN** the turn succeeds and writes no report
- **THEN** the station ends `not-scored` with reason `report`

#### Scenario: Quota

- **WHEN** the turn ends on quota
- **THEN** the station ends `quota`
