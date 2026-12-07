# Spec Delta

## ADDED Requirements

### Requirement: Describe how to check an implementation against a change

The spec port SHALL describe, for a work item id, the folder of its change and the guidance for checking an implementation against it, without running anything.

#### Scenario: Conformance description

- **WHEN** the review asks the spec port how to check work item `add-widget`
- **THEN** it gets the change folder of `add-widget` and a prompt describing what to compare
