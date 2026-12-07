# Spec Delta

## MODIFIED Requirements

### Requirement: Repair a failed check in the same session

The station SHALL keep one agent VM and Agent binding for the whole run. When a check fails and fewer than `maxRepairs` repairs have run, it SHALL send the agent a repair prompt naming the check command, its exit code or timeout, and the last 8 KiB of its stdout and stderr, then capture, validate and check the new candidate as a new attempt in a fresh check VM. Only a failed check or a candidate whose only gated paths are existing tests SHALL start a repair.

#### Scenario: A repair passes the check

- **GIVEN** `maxRepairs` is 2 and the first check fails
- **WHEN** the repaired candidate passes its check
- **THEN** the station publishes it and reports both checks in order

#### Scenario: Repairs run out

- **GIVEN** `maxRepairs` is 1
- **WHEN** both checks fail
- **THEN** the station reports `check-failed` with both checks and creates no branch

#### Scenario: A repair turn hits quota

- **WHEN** the agent reports `quota` during a repair
- **THEN** the station reports `quota` with the checks that already ran

## ADDED Requirements

### Requirement: Repair a candidate that changes existing tests

When the only gated paths of a candidate are test files present in the base and fewer than `maxRepairs` repairs have run, the station SHALL keep the candidate as the run checkpoint and send the agent a repair prompt in the same session that names those files and asks it to restore them. Test repairs SHALL share the `maxRepairs` budget with check repairs and SHALL be recorded so a resumed run keeps the count.

#### Scenario: The agent restores the tests

- **GIVEN** `maxRepairs` is 1
- **WHEN** the first candidate modifies an existing test and the repaired candidate restores it and passes its check
- **THEN** the station publishes the repaired candidate with one check

#### Scenario: No repairs left

- **GIVEN** `maxRepairs` is 0
- **WHEN** the candidate modifies an existing test
- **THEN** the station reports `gate-changed` naming the test without running the check

#### Scenario: A protected input changed beside a test

- **WHEN** the candidate modifies an existing test and a lockfile
- **THEN** the station reports `gate-changed` without a repair
