## ADDED Requirements

### Requirement: Print conformance findings

`loopfab verify <id>` SHALL pass the spec adapter's conformance description for `<id>` to the station and print conformance findings after the scenario verdicts under `conformance:`, each with severity, dimension, requirement and message, and the location when there is one. It SHALL print `spec conformance not checked` for a `not-checked` result. `loopfab status <id>` SHALL show the same lines for a verify run.

#### Scenario: Unmet requirement

- **WHEN** verify reports a `high` finding for an unimplemented requirement
- **THEN** the output lists it under `conformance:` with its severity and requirement, and the command exits 4

#### Scenario: Not checked

- **WHEN** the conformance turn writes no valid report
- **THEN** the output says `spec conformance not checked`
