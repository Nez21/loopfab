# Spec Delta

## ADDED Requirements

### Requirement: Repair a failed check in the same session

The station SHALL keep one agent VM and Agent binding for the whole run. When a check fails and fewer than `maxRepairs` repairs have run, it SHALL send the agent a repair prompt naming the check command, its exit code or timeout, and the last 8 KiB of its stdout and stderr, then capture, validate and check the new candidate as a new attempt in a fresh check VM. Only a failed check SHALL start a repair.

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

## MODIFIED Requirements

### Requirement: Return a bounded outcome and clean up attempt resources

The station SHALL return a structured result identifying the work item, base, and outcome, plus every check that ran, in order. It SHALL release all VMs, temporary files, and temporary refs on success, failure, or interruption. Caller interruption SHALL remain interruption. The result SHALL NOT expose agent prompts, transcripts, or credentials.

#### Scenario: The caller interrupts a running check

- **WHEN** the caller interrupts before publication
- **THEN** the caller observes interruption, the station releases attempt resources, and no branch is created
