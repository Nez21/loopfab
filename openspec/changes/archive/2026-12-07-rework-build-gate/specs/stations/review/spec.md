# Spec Delta

## ADDED Requirements

### Requirement: Check changes to existing tests

Group review prompts SHALL ask reviewers to report changes to existing tests that weaken assertions or remove cases without a matching behaviour change, as `test` findings.

#### Scenario: Group prompt

- **WHEN** a group review turn starts
- **THEN** its prompt asks the reviewer to check changes to existing tests
