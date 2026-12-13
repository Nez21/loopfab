## ADDED Requirements

### Requirement: Show verify runs

`loopfab status` SHALL list verify runs with stage `verify` and their outcome. `loopfab status <id>` SHALL show a verify run's status, base, head, plan digest, number of rounds, the last round's verdicts by scenario and the tests branch.

#### Scenario: Failed verify

- **GIVEN** a verify run `a` whose last round failed one scenario
- **WHEN** the user runs `loopfab status a`
- **THEN** it shows the verify run as finished with that scenario as `[fail]`
