## ADDED Requirements

### Requirement: Leave acceptance test tasks out of conformance

The conformance prompt SHALL name the configured acceptance test paths, say that verify owns the files that match them, and tell the agent not to report a task, requirement or design decision that asks for changes to those files.

#### Scenario: Conformance prompt names acceptance paths

- **GIVEN** the acceptance paths are `tests/**`
- **WHEN** verify runs the conformance turn
- **THEN** its prompt names `tests/**` and says not to report tasks about changing those files
