## REMOVED Requirements

### Requirement: Retire the tests of removed scenarios

**Reason**: Replaced by "Retire the tests of removed and modified scenarios", which also retires earlier tests of modified scenarios.

## ADDED Requirements

### Requirement: Retire the tests of removed and modified scenarios

Removed scenarios SHALL NOT be plan items. The token of a removed scenario that is not a plan token SHALL be retired, and so SHALL the token of every modified plan item. Each earlier acceptance file at head whose content contains `[<token>]` for a retired token SHALL be a retired file: the station SHALL leave it out of the base, head, regression and published trees, record its path, mode and blob, and leave it out again on a frozen rerun.

#### Scenario: Earlier test of a removed scenario

- **GIVEN** an earlier acceptance file names `sc:aaaaaaaa` and the change removes that scenario
- **WHEN** verify runs
- **THEN** the file is not in the published tests tree, the regression run doesn't run it, and the outcome lists it as retired

#### Scenario: Earlier test of a modified scenario

- **GIVEN** an earlier acceptance file names `sc:bbbbbbbb` and the change modifies the requirement of that scenario
- **WHEN** verify runs
- **THEN** the file is not in the published tests tree and the outcome lists it as retired, and the new tests for `sc:bbbbbbbb` are run on base and head

#### Scenario: Scenario removed and added again

- **WHEN** the change removes a requirement and adds one with the same name and scenarios
- **THEN** their tokens are plan items and no file is retired
