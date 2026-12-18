## ADDED Requirements

### Requirement: Send conformance findings with verify feedback

The feedback of a verify step that ends `failed` SHALL list every conformance finding after the failed scenarios and regressions, with its severity, requirement, message and location.

#### Scenario: Conformance feedback

- **WHEN** a verify step ends `failed` with a `high` conformance finding about an unfinished task
- **THEN** that build's prompt names the task with the finding's message

## REMOVED Requirements

### Requirement: Send conformance findings to the build

**Reason**: Review no longer checks conformance.

**Migration**: Conformance findings reach the build through failed-verify feedback; see "Send conformance findings with verify feedback".

## MODIFIED Requirements

### Requirement: Stop a verify loop that makes no progress

Each verify step SHALL record its failing count: the scenarios with verdict `fail`, plus the regressions, plus the `critical` and `high` conformance findings; or 0 when the step doesn't end `failed`. When a verify step ends `failed` and the previous verify step of the same run also ended `failed` with a failing count no higher than the new one, the workflow SHALL end `stalled` with exit 4. The note SHALL name both counts. `loopfab status` SHALL show each verify step's failing count.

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

#### Scenario: Conformance finding left in place

- **GIVEN** a verify step that ended `failed` with one `high` conformance finding
- **WHEN** the next verify step ends `failed` with the same finding
- **THEN** the workflow ends `stalled`
