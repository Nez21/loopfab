# runs/transcripts Specification

## Purpose

Keep what the agent was asked, said and ran in each turn of a work item, apart from run state and telemetry, so a run can be examined and judged after it ends.

## Requirements

### Requirement: Keep transcripts in order

The service SHALL add a transcript, given as opaque text, to a work item and SHALL list and read them by number, starting at 1, in the order they were stored. A work item without transcripts SHALL read as none. When several callers add at the same time, every stored transcript SHALL be kept under its own number. An invalid work item ID SHALL be refused before anything is written.

#### Scenario: Two turns

- **WHEN** a caller adds `t1` and then `t2` for `fix-widget`
- **THEN** transcript 1 of `fix-widget` is `t1` and transcript 2 is `t2`

#### Scenario: Reviewers that end together

- **WHEN** two callers add a transcript for the same work item at the same time and both succeed
- **THEN** both can be read, under different numbers

### Requirement: Store transcripts on their own Git ref

The Git adapter SHALL store each transcript as its own file in the tree of `refs/loopfab/transcripts/<id>`, with one commit per addition. It SHALL NOT change the run state, the telemetry log or any branch.

#### Scenario: Other refs unchanged

- **WHEN** a transcript is added for a work item that has runs and telemetry
- **THEN** only `refs/loopfab/transcripts/<id>` changes
