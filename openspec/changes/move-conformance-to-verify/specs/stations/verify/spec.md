## ADDED Requirements

### Requirement: Check conformance after the tests

When the verify input describes a conformance check and its folder exists at head, the station SHALL run one read-only `verify-conformance` turn after the tests: after the base, head and regression runs of the final attempt, and after the head run of a frozen rerun. The turn SHALL get head read-only, the diff from base, the changed files and each scenario's verdict from that run.

#### Scenario: Built spec change

- **WHEN** verify finishes its test runs and the described change folder is at head
- **THEN** a `verify-conformance` turn runs and its prompt lists each scenario token with its verdict

#### Scenario: No change folder

- **WHEN** the described folder is not at head
- **THEN** no conformance turn runs

#### Scenario: Frozen rerun

- **WHEN** verify reruns frozen tests on a new build of a spec change
- **THEN** a conformance turn runs after the head run

### Requirement: Skip conformance when verify cannot judge

The station SHALL NOT run the conformance turn when verify ends `blocked`, `plan-disputed`, `invalid-candidate`, `agent-error` or quota before it.

#### Scenario: Blocked head

- **WHEN** the head run has no readable results
- **THEN** verify ends `blocked` and no conformance turn runs

### Requirement: Keep anchored conformance findings

A conformance finding that quotes code SHALL be kept only if the quote is found in that file at head, and SHALL carry the line range. A finding without a quote SHALL be kept without a location. Dropped findings SHALL be counted as unanchored.

#### Scenario: Quote not found

- **WHEN** a conformance finding quotes code that is not in the named file at head
- **THEN** the finding is dropped and counted as unanchored

### Requirement: Record conformance

The station SHALL record the conformance result in the round and the outcome: `checked` with its findings and unanchored count, or `not-checked` when the turn writes no valid report or its agent fails. Quota SHALL pause verify; a rerun SHALL skip the turn when the round already has a result.

#### Scenario: Missing report

- **WHEN** the conformance turn writes no valid report and every scenario passes
- **THEN** verify ends `passed` with conformance `not-checked`

#### Scenario: Quota during conformance

- **WHEN** the conformance turn hits quota and verify is rerun
- **THEN** the conformance turn runs again and the agent writes no new tests

## MODIFIED Requirements

### Requirement: Compute the verify outcome

The verify station SHALL finish as `failed` when any item fails, there is a regression, or conformance has a `critical` or `high` finding; else `blocked` when any item is blocked or the earlier tests' run has no readable results; else `inconclusive` when any is missing or inconclusive or none passed; else `passed`. A failing item SHALL carry the test case's message cut to 500 characters, never the test source. An unreadable earlier-tests run SHALL add the detail `regression run: <reason>`.

#### Scenario: One fails, one blocked

- **WHEN** one item fails and another is blocked
- **THEN** the outcome is `failed`

#### Scenario: Regression with all scenarios passing

- **WHEN** every item passes and there is one regression
- **THEN** the outcome is `failed`

#### Scenario: Earlier tests time out

- **WHEN** every item passes and the earlier tests' run times out
- **THEN** the outcome is `blocked` with a `regression run:` detail

#### Scenario: Serious conformance finding

- **WHEN** every item passes and conformance reports one `high` finding
- **THEN** the outcome is `failed`

#### Scenario: Minor conformance finding

- **WHEN** every item passes and conformance reports only `medium` and `low` findings
- **THEN** the outcome is `passed` and the findings are listed
