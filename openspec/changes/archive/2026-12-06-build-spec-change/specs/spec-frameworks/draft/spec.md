# Spec Delta

## ADDED Requirements

### Requirement: Describe how to implement a change

The spec port SHALL describe how to implement the change for a work item ID: the repository-relative directory that holds it, the agent's prompt, and the file names inside that directory the agent may edit while implementing it.

#### Scenario: Implementation of a drafted change

- **GIVEN** a change drafted for work item `add-farewell`
- **WHEN** the station asks the port how to implement `add-farewell`
- **THEN** the directory is the one the draft was written to
