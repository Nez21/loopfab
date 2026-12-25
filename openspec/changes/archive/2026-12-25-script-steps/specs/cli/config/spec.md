# Spec Delta

## ADDED Requirements

### Requirement: Declare script steps

A workflow step MAY be `{ script, on }`, where `script` is a non-empty shell command, with the optional keys `maxRuns`, `timeoutSeconds`, `image`, `cpus`, `memoryMib` and `allow`, a list of `host:port`. Its outcomes SHALL be `passed` and `failed`. The timeout SHALL default to 600 seconds, the image to the image of the build check, and `allow` to no host.

#### Scenario: Audit step

- **WHEN** a workflow has the step `audit: { script: pnpm audit, allow: ["registry.npmjs.org:443"], on: { passed: verify, failed: repair } }`
- **THEN** the config is accepted

#### Scenario: Defaults

- **GIVEN** `build.check.image` is set
- **WHEN** a step sets only `script`
- **THEN** it runs in that image for at most 600 seconds, without network access

### Requirement: Refuse invalid script steps

The run SHALL be refused with exit 2, naming the path, when a script step is the start step, routes an outcome other than `passed` or `failed`, has an empty `script`, or sets a key that script steps do not have, such as `feedback`. A step with both `script` and another kind's key SHALL be refused too.

#### Scenario: Script as the start step

- **WHEN** a workflow starts at a script step
- **THEN** the run is refused and the message names `workflows.<name>.start` and says a script needs an earlier build

#### Scenario: Unknown outcome

- **WHEN** a script step routes `published`
- **THEN** the run is refused and the message names the route

#### Scenario: Feedback on a script

- **WHEN** a script step sets `feedback: true`
- **THEN** the run is refused
