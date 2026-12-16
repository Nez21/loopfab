## MODIFIED Requirements

### Requirement: Name the agent-error reason

The adapter SHALL give each `agent-error` one reason: `configuration` for unusable adapter options, `runtime` for sandbox command failures, `timeout` for the deadline, `network` when Codex reports waiting for the network in three consecutive records, `protocol` for malformed, contradictory or missing terminal records, `turn-failed` for a non-quota terminal Codex failure, and `exit` for a nonzero exit without a terminal failure. It SHALL include the exit code when the process exited.

#### Scenario: Codex reports another terminal failure

- **WHEN** Codex reports a terminal failure that is not quota and exits nonzero
- **THEN** the turn fails as `agent-error` with reason `turn-failed` and the exit code, without the failure message

#### Scenario: Codex stalls past the deadline

- **WHEN** the process does not terminate before the deadline
- **THEN** the turn fails as `agent-error` with reason `timeout`

#### Scenario: Codex cannot reach the endpoint

- **WHEN** Codex prints three consecutive `Reconnecting... waiting for network` error records
- **THEN** the turn fails as `agent-error` with reason `network` without waiting for the deadline

#### Scenario: Network recovers

- **WHEN** Codex prints two network-wait records and then any other record
- **THEN** the count starts again and the turn continues
