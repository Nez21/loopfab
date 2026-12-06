# Spec Delta

## ADDED Requirements

### Requirement: Show approval gates

For a workflow run, `loopfab status <id>` SHALL show a gate step with its decision and commit, or as waiting with the branch and commit it waits on.

#### Scenario: Waiting gate

- **GIVEN** a workflow run `a` paused at a gate after the spec published
- **WHEN** the user runs `loopfab status a`
- **THEN** the gate step shows it is waiting for approval of `loopfab/spec/a` at the spec commit
