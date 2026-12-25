## ADDED Requirements

### Requirement: Show zero tokens without agent turns

`loopfab stats` SHALL show token totals of zero where no agent turn ran, and SHALL show them as unknown only when turns ran and none reported usage.

#### Scenario: Archive step

- **GIVEN** a workflow run whose `archive` step ran one check and no agent turn
- **WHEN** the user runs `loopfab stats <id>`
- **THEN** its line shows `0 turns` with `in 0`, `cached 0` and `out 0`
