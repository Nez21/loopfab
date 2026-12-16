## ADDED Requirements

### Requirement: Summarize verify scenarios

A verify step summary SHALL include the number of scenarios declared not testable when that number is nonzero. Otherwise its summary SHALL remain unchanged.

#### Scenario: A scenario is not testable

- **WHEN** a verify step has one passing scenario and one not-testable scenario
- **THEN** its summary says `passed, 1 of 2 scenario(s) passed, 1 not testable`

#### Scenario: No scenario is not testable

- **WHEN** a verify step has one passing scenario and one failing scenario
- **THEN** its summary says `failed, 1 of 2 scenario(s) passed`
