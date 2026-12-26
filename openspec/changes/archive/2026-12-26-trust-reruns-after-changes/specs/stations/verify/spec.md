# Spec Delta

## ADDED Requirements

### Requirement: Fail scenarios that a rerun loses

On a frozen rerun, an item that has no case on head but had one in an earlier round SHALL be `fail`. Its message SHALL list the failing cases without a token in the head run, by name and message, cut to 500 characters. An item that never had a case SHALL stay `missing`, and a `not-testable` item SHALL stay `not-testable`.

#### Scenario: Frozen test file does not load

- **GIVEN** a scenario failed in the first round and a repair makes the frozen test file fail to load
- **WHEN** verify reruns the frozen tests
- **THEN** the item is `fail` with the load error as its message, and the outcome is `failed`

#### Scenario: Test never existed

- **WHEN** frozen tests rerun and an item had no case in any earlier round
- **THEN** the item is `missing`

## MODIFIED Requirements

### Requirement: Judge each scenario from base and head

The verify station SHALL give an item `blocked` when the head run is blocked, `missing` with no head case unless a frozen rerun lost it, `inconclusive` when skipped on head, `fail` when it fails on head (a regression if it passed on base), and `pass` when it passes on head and fails or has no case on base. Passing on both SHALL be `inconclusive` for an added scenario and `pass` for a modified one. Passing on head with a skipped or blocked base SHALL be `inconclusive`.

#### Scenario: Fails on base, passes on head

- **WHEN** a scenario's test fails on base and passes on head
- **THEN** the item passes

#### Scenario: Passes on both for an added scenario

- **WHEN** a test for an added scenario passes on base and head
- **THEN** the item is `inconclusive` with the reason that it passes on base

#### Scenario: Test file fails to load on base

- **WHEN** the base JUnit has no case for a scenario and head passes it
- **THEN** the item passes

### Requirement: Report regressions

A failed or errored case in the earlier tests SHALL be a regression, carrying its token, or its name when it has none, and its message cut to 500 characters. A case whose token is in the plan SHALL be ignored. The station SHALL store the regressions in the round and the outcome, and SHALL NOT ask the verify agent to repair them.

#### Scenario: Earlier scenario breaks

- **GIVEN** an earlier test for `sc:aaaaaaaa`, which is not in the plan, fails on head
- **WHEN** verify finishes
- **THEN** the outcome lists a regression for `sc:aaaaaaaa` with the failure message

#### Scenario: Scenario the change modifies

- **GIVEN** an earlier test for a token that is in the plan fails on head
- **WHEN** verify finishes
- **THEN** no regression is reported for that token

#### Scenario: Earlier test file does not load

- **GIVEN** an earlier test file fails to load on head and the runner reports one failing case without a token
- **WHEN** verify finishes and every planned scenario passes
- **THEN** the outcome is `failed` with a regression that carries the case's name and message

### Requirement: Freeze and publish the acceptance tests

After the last round the verify station SHALL commit the accepted files on top of the build commit and publish the commit as `loopfab/verify/<id>`, creating the branch when absent and otherwise moving it only from the commit it recorded, which a new plan or build SHALL keep. A moved branch SHALL finish as `branch-conflict`. The build branch SHALL never contain the tests.

#### Scenario: Published tests

- **WHEN** verify finishes after accepting tests
- **THEN** `loopfab/verify/<id>` points at a commit whose parent is the build commit and which adds only the test files

#### Scenario: Quota pause after a new plan

- **GIVEN** verify published tests, the plan changed and the next verify run paused on quota
- **WHEN** verify resumes and accepts new tests
- **THEN** `loopfab/verify/<id>` moves from the earlier tests to the new ones
