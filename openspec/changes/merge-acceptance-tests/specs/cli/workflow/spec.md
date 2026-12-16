## ADDED Requirements

### Requirement: Merge acceptance tests at archive

An archive step SHALL pass the archive station the tests of the workflow's latest verify step when that step ended `passed`, read from its verify record, with the `tests` commit message. With no verify step, or when the latest one ended otherwise, it SHALL pass no tests.

#### Scenario: Feature merges its tests

- **WHEN** a `feature` workflow's verify step passes with one test file and the archive step runs
- **THEN** the build branch holds that test file and the archive step ends `archived`

#### Scenario: Fix has no tests

- **WHEN** a `fix` workflow with no verify step reaches its archive step
- **THEN** no tests are merged
