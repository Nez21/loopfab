# sandbox/microvm Delta

## ADDED Requirements

### Requirement: Limit the secret to named headers

A secret SHALL name at least one request header. The real value SHALL be substituted only in those headers, never in another header, the URL or the body. For agents, the header SHALL be `Authorization`.

#### Scenario: Placeholder in another header

- **GIVEN** a VM with a secret limited to `Authorization`
- **WHEN** a command sends the placeholder to the bound host in the header `X-Note`
- **THEN** the host does not receive the real value

#### Scenario: Agent request

- **WHEN** the agent calls its gateway with the placeholder in `Authorization`
- **THEN** the gateway receives the real value

#### Scenario: No header named

- **WHEN** a VM is created with a secret that names no header
- **THEN** creation fails with an invalid-spec error before anything boots
