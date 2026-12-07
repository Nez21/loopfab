# Spec Delta

## ADDED Requirements

### Requirement: Declare archive steps

A workflow step MAY be `{ tool: archive, on }`. The configuration SHALL be refused when such a step routes an outcome the archive station does not have, takes `feedback`, or is the start step.

#### Scenario: Archive as the start step

- **WHEN** a workflow starts at an archive step
- **THEN** the run is refused and names the path `workflows.<name>.start`

#### Scenario: Unknown archive outcome

- **WHEN** an archive step routes `published`
- **THEN** the run is refused and names the route
