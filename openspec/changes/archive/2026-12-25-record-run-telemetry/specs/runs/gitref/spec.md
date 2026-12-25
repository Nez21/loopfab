## ADDED Requirements

### Requirement: Store telemetry logs on telemetry refs

The adapter SHALL store each append to the log of work item `<id>` as a commit on `refs/loopfab/telemetry/<id>` whose parent is the previous append and whose tree holds `telemetry.jsonl` with one entry per line. Telemetry refs SHALL stay outside `refs/loopfab/runs/` and `refs/loopfab/checkpoints/`. It SHALL run host Git without hooks, system or global config.

#### Scenario: Log history

- **WHEN** two entries are appended to `fix-widget`
- **THEN** `refs/loopfab/telemetry/fix-widget` has two first-parent commits and its `telemetry.jsonl` has two lines

#### Scenario: Run listings stay apart

- **GIVEN** a telemetry log for `fix-widget` and no runs
- **WHEN** the `build` run store lists runs
- **THEN** it finds no run

### Requirement: Retry a telemetry append that lost a race

The adapter SHALL move a telemetry ref with compare-and-swap on the commit it read, and when another append moved the ref first it SHALL retry from the new head, a bounded number of times, before failing with `TelemetryError`.

#### Scenario: Lost race

- **GIVEN** another process moves `refs/loopfab/telemetry/fix-widget` between the read and the update
- **WHEN** an append runs
- **THEN** it retries on the new head and both entries are kept
