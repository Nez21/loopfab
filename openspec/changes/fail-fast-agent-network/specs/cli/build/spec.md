## ADDED Requirements

### Requirement: Explain a network failure

When a build ends as `agent-error` with reason `network`, the outcome line SHALL say that the agent VM could not reach the model endpoint and that a private endpoint needs `--dns` or `LOOPFAB_DNS`.

#### Scenario: Endpoint unreachable

- **WHEN** a build ends as `agent-error` with reason `network`
- **THEN** the outcome line reads `agent-error: network (the agent VM could not reach the model endpoint; a private endpoint needs --dns or LOOPFAB_DNS)`
