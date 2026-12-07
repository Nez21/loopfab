# Spec Delta

## ADDED Requirements

### Requirement: Send conformance findings to the build

A workflow review step SHALL pass the spec adapter's conformance description, and a `findings` outcome SHALL list conformance findings in the workflow feedback after the code findings.

#### Scenario: Conformance feedback

- **WHEN** a review step finds an unfinished task and routes to a feedback build step
- **THEN** that build's prompt names the task
