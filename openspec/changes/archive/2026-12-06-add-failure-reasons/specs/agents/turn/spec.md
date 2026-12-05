# Spec Delta

## MODIFIED Requirements

### Requirement: Report typed turn failures

The service SHALL report quota or usage-limit exhaustion as `quota` and other expected failures as `agent-error`. An `agent-error` SHALL carry a provider-neutral reason, one of `configuration`, `runtime`, `timeout`, `protocol`, `turn-failed` or `exit`, and the agent process exit code when one is known. The failure SHALL NOT expose credentials or raw provider payloads.

#### Scenario: Quota exhausted

- **WHEN** the bound agent cannot complete the turn because its quota or usage limit is exhausted
- **THEN** the caller receives a `quota` failure that it can distinguish without examining text

#### Scenario: Other execution failure

- **WHEN** the bound agent fails for a reason other than quota exhaustion
- **THEN** the caller receives an `agent-error` failure with a reason it can distinguish without examining text
