# Spec Delta

## ADDED Requirements

### Requirement: Declare approval gates

A workflow step MAY be `{ gate: approval }` instead of naming a stage, with routes from `approved` and `rejected`. The run SHALL be refused with exit 2, naming the path, when a gate routes another outcome, takes `feedback`, or is the start step.

#### Scenario: Gate as the start step

- **WHEN** a workflow starts at an approval gate
- **THEN** the run is refused and the message names the start
