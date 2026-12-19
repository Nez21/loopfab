## MODIFIED Requirements

### Requirement: Merge acceptance tests at archive

An archive step SHALL pass the archive station the tests of the workflow's latest verify step when that step ended `passed`, read from its verify record, with its added and retired files and the `tests` commit message. With no verify step, or when the latest one ended otherwise, it SHALL pass no tests.

#### Scenario: Feature merges its tests

- **WHEN** a `feature` workflow's verify step passes with one test file and the archive step runs
- **THEN** the build branch holds that test file and the archive step ends `archived`

#### Scenario: Fix has no tests

- **WHEN** a `fix` workflow with no verify step reaches its archive step
- **THEN** no tests are merged

#### Scenario: Retired file removed at archive

- **WHEN** the passed verify step retired one file and the archive step runs
- **THEN** the build branch lacks that file and the step summary says one acceptance test file was removed
