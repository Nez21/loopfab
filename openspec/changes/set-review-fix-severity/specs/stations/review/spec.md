## ADDED Requirements

### Requirement: Fix only findings at or above a severity

The station SHALL take a fix severity, one of `critical`, `high`, `medium` or `low`. A complete review SHALL end `findings` only when a kept finding has that severity or a higher one; otherwise it SHALL end `clean`. The outcome SHALL keep every finding either way. A finished review run again with another fix severity SHALL compute its outcome from the recorded findings without starting a VM.

#### Scenario: Only low findings

- **GIVEN** a fix severity of `medium`
- **WHEN** a review keeps only `low` findings
- **THEN** it ends `clean` and the outcome lists those findings

#### Scenario: A medium finding

- **GIVEN** a fix severity of `medium`
- **WHEN** a review keeps a `medium` finding
- **THEN** it ends `findings`

#### Scenario: Every finding counts

- **GIVEN** a fix severity of `low`
- **WHEN** a review keeps only `low` findings
- **THEN** it ends `findings`
