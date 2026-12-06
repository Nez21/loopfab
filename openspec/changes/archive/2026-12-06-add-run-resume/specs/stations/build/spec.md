# Spec Delta

## ADDED Requirements

### Requirement: Record run progress

The station SHALL save the run in `RunState` under the work item ID: `running` before the first turn, `running` with a new checkpoint commit and agent session after a turn whose check failed with repairs left, `paused` when a turn ends with quota, and `finished` with the outcome otherwise. Each save SHALL hold every check's output and the prompt still to send. A failed compare-and-swap SHALL fail the build in phase `state`.

#### Scenario: Quota on a repair turn

- **GIVEN** a first check that failed and one repair allowed
- **WHEN** the repair turn ends with quota
- **THEN** the run is `paused`, keeps the checkpoint and session from the first turn, and the repair prompt is pending

#### Scenario: Build failure keeps the last save

- **WHEN** the build fails after the run was saved as `running`
- **THEN** the record is unchanged

### Requirement: Resume a recorded run

When a `paused` or `running` record exists, the station SHALL use its base, rebuild the agent workspace from its checkpoint as uncommitted changes against the base, restore its agent session, send its pending prompt and keep its checks. It SHALL fail in phase `input` when the record is finished, its base differs from the input or the issue body changed.

#### Scenario: Resume after quota

- **GIVEN** a run paused on its first turn
- **WHEN** the build runs again and the check passes
- **THEN** the original issue body is sent again and the run publishes and is `finished`

#### Scenario: Resume a repair

- **GIVEN** a run paused during a repair
- **WHEN** the build runs again
- **THEN** the new agent VM holds the checkpoint's changes, the session is restored, the repair prompt is sent and the earlier check is kept
