## ADDED Requirements

### Requirement: Print disputes

`loopfab verify` and `loopfab status` SHALL print each dispute as `[dispute] <token> <ruling>` with its reason or detail indented below. The summary SHALL add `, N disputed` when there are disputes. `plan-disputed` SHALL exit 4.

#### Scenario: Ruled dispute

- **WHEN** the outcome lists a dispute on `sc:aaaaaaaa` ruled `code-wrong`
- **THEN** the output has `[dispute] sc:aaaaaaaa code-wrong` followed by the indented reason
