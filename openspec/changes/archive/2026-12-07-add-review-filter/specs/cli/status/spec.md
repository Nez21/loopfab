# Spec Delta

## ADDED Requirements

### Requirement: Show filtered findings of a review

`loopfab status <id>` for a review SHALL list each dropped finding with its location, the filter's reason and the location of the quoted evidence, and SHALL show the number of rejected drop proposals.

#### Scenario: Dropped finding

- **GIVEN** a finished review whose filter dropped a finding
- **WHEN** the user runs `loopfab status <id>`
- **THEN** the review details list the dropped finding with its reason and evidence location
