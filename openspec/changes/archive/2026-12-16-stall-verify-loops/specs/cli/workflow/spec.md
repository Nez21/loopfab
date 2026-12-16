## ADDED Requirements

### Requirement: Stop a verify loop that makes no progress

Each verify step SHALL record its failing count: the scenarios with verdict `fail` plus the regressions, or 0 when the step doesn't end `failed`. When a verify step ends `failed` and the previous verify step of the same workflow run also ended `failed` with a failing count no higher than the new one, the workflow SHALL end `stalled` with exit 4 instead of taking the next step. The note SHALL name both counts. `loopfab status` SHALL show each verify step's failing count.

#### Scenario: Repair doesn't reduce failures

- **GIVEN** a verify step that ended `failed` with 2 failing scenarios
- **WHEN** the next verify step ends `failed` with 2 failing scenarios
- **THEN** the workflow ends `stalled` with exit 4 and the note names both counts

#### Scenario: Repair reduces failures

- **GIVEN** a verify step that ended `failed` with 2 failing scenarios
- **WHEN** the next verify step ends `failed` with 1 failing scenario
- **THEN** the workflow takes the step its routes name

#### Scenario: New loop after a passed verify

- **GIVEN** a verify step that ended `passed` and a later build from review findings
- **WHEN** the next verify step ends `failed`
- **THEN** the workflow takes the step its routes name
