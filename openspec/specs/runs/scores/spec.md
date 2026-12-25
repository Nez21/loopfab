# runs/scores Specification

## Purpose

Keep an append-only log of scores for each work item, apart from run state and telemetry, so runs can be compared later and a changed rubric does not erase old results.

## Requirements

### Requirement: Append scores to a work item's log

The service SHALL append an entry, given as opaque text without a newline, to the score log of a work item, and SHALL read the log back as its entries in append order. A work item without scores SHALL read as none. Concurrent appends SHALL all be kept. An invalid work item ID or an entry with a newline SHALL be refused before anything is written.

#### Scenario: Scored twice

- **WHEN** a caller appends `s1` and then `s2` for `fix-widget`
- **THEN** reading the score log of `fix-widget` returns `s1`, `s2`

#### Scenario: Entry with a newline

- **WHEN** a caller appends `a\nb`
- **THEN** the append fails and the log is unchanged

### Requirement: Keep scores in their own Git ref

The Git adapter SHALL store the score log of a work item at `refs/loopfab/scores/<id>`. It SHALL NOT change the telemetry log, the run state or any branch.

#### Scenario: Telemetry unchanged

- **GIVEN** a work item with a telemetry log
- **WHEN** a score is appended for it
- **THEN** `refs/loopfab/scores/<id>` exists and `refs/loopfab/telemetry/<id>` is unchanged
