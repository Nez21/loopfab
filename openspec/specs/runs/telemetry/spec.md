# runs/telemetry Specification

## Purpose

Keep an append-only log of telemetry entries for each work item, apart from run state, so cost and timing outlive the command that produced them.

## Requirements

### Requirement: Append entries to a work item's log

The service SHALL append an entry, given as opaque text without a newline, to the log of a work item, and SHALL read a work item's log back as its entries in append order. A work item with no log SHALL read as none. Callers own the format of their entries.

#### Scenario: Two appends

- **WHEN** a caller appends `e1` and then `e2` to the log of `fix-widget`
- **THEN** reading the log of `fix-widget` returns `e1`, `e2`

#### Scenario: No log

- **WHEN** a caller reads the log of a work item that never had an entry
- **THEN** it receives none

### Requirement: Keep concurrent appends

When two callers append to the same log at the same time, the service SHALL keep both entries and SHALL NOT drop or reorder an entry that a caller saw as saved. An append that cannot be stored SHALL fail with `TelemetryError` and leave the log unchanged.

#### Scenario: Parallel invocations

- **GIVEN** the log of `fix-widget` holds `e1`
- **WHEN** two callers append `e2` and `e3` at the same time and both succeed
- **THEN** the log holds `e1` followed by `e2` and `e3` in the order they were stored

### Requirement: List logged work items

The service SHALL list every work item that has a log, with the time of its latest append.

#### Scenario: Two work items

- **GIVEN** logs for `a` and `b`
- **WHEN** a caller lists logs
- **THEN** it receives `a` and `b`, each with its latest append time

### Requirement: Reject unsafe telemetry input

The service SHALL fail with `TelemetryError` before writing when the work item ID does not follow the work item ID syntax or the entry contains a newline.

#### Scenario: Entry with a newline

- **WHEN** a caller appends `a\nb`
- **THEN** the append fails with `TelemetryError` and the log is unchanged
