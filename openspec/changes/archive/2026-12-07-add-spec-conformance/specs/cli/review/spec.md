# Spec Delta

## ADDED Requirements

### Requirement: Report conformance findings

`loopfab review <id>` SHALL pass the spec adapter's conformance description for `<id>` to the review and print conformance findings after the code findings, each with severity, dimension, requirement and message, and the location when there is one. `loopfab status <id>` SHALL show the same section for a review run.

#### Scenario: Unmet requirement

- **WHEN** the review of a built spec change reports an unimplemented requirement
- **THEN** the output lists it under `conformance:` and the command exits 4
