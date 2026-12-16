## ADDED Requirements

### Requirement: Rerun earlier acceptance tests on head

After the head run, the verify station SHALL run the earlier acceptance tests, meaning the files in the head tree under the acceptance paths that the candidate did not add, in one more offline VM on head with the acceptance command and the head tree's dependency delta. It SHALL do so on a frozen rerun too. It SHALL start no such VM when there are no earlier files or the head run is blocked.

#### Scenario: Earlier tests run on head

- **GIVEN** a head tree with an earlier acceptance file and a candidate that adds one file
- **WHEN** verify runs
- **THEN** a third test VM runs only the earlier file on head

#### Scenario: No earlier tests

- **GIVEN** a head tree with no files under the acceptance paths besides the candidate's
- **WHEN** verify runs
- **THEN** it starts only the base and head test VMs

### Requirement: Report regressions

A failed or errored case in the earlier tests whose token is not in the plan SHALL be a regression, carrying its token and its message cut to 500 characters. A case whose token is in the plan SHALL be ignored. The station SHALL store the regressions in the round and the outcome, and SHALL NOT ask the verify agent to repair them.

#### Scenario: Earlier scenario breaks

- **GIVEN** an earlier test for `sc:aaaaaaaa`, which is not in the plan, fails on head
- **WHEN** verify finishes
- **THEN** the outcome lists a regression for `sc:aaaaaaaa` with the failure message

#### Scenario: Scenario the change modifies

- **GIVEN** an earlier test for a token that is in the plan fails on head
- **WHEN** verify finishes
- **THEN** no regression is reported for that token

## MODIFIED Requirements

### Requirement: Compute the verify outcome

The verify station SHALL finish as `failed` when any item fails or there is a regression, else `blocked` when any is blocked or the earlier tests' run has no readable results, else `inconclusive` when any is missing or inconclusive or none passed, else `passed`. A failing item SHALL carry the test case's message cut to 500 characters, never the test source. An unreadable earlier-tests run SHALL add the detail `regression run: <reason>`.

#### Scenario: One fails, one blocked

- **WHEN** one item fails and another is blocked
- **THEN** the outcome is `failed`

#### Scenario: Regression with all scenarios passing

- **WHEN** every item passes and there is one regression
- **THEN** the outcome is `failed`

#### Scenario: Earlier tests time out

- **WHEN** every item passes and the earlier tests' run times out
- **THEN** the outcome is `blocked` with a `regression run:` detail
