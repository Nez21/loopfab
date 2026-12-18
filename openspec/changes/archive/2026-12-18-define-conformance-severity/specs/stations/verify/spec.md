## ADDED Requirements

### Requirement: Define conformance severities

The conformance turn's prompt SHALL define the severities. `critical`: a described behaviour is broken with lost data, exposed secrets or a crash. `high`: a requirement, scenario, task or design decision of the change is not met for the input it describes. `medium`: an edge case or input the change does not describe, or a departure with no effect on described behaviour. `low`: naming, clarity or style. When unsure, the prompt SHALL ask for the lower level.

#### Scenario: Severity definitions

- **WHEN** the `verify-conformance` turn starts
- **THEN** its prompt defines `critical`, `high`, `medium` and `low`, says that a finding about input the change does not describe is `medium` at most, and asks for the lower level when unsure
