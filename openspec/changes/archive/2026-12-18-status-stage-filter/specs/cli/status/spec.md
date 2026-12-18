# Spec Delta

## ADDED Requirements

### Requirement: Filter recorded runs by stage

`loopfab status --stage <stage>` SHALL list only runs of the specified stage, using the same tab-separated fields and relative order as the unfiltered listing. The accepted stages SHALL be `spec`, `build`, `review`, `verify` and `workflow`. When no matching runs exist, it SHALL print `no <stage> runs recorded` and exit 0.

#### Scenario: Filter each stage

- **GIVEN** recorded runs for `spec`, `build`, `review`, `verify` and `workflow`, including two build runs `a` and `b`
- **WHEN** the user runs `loopfab status --stage build`
- **THEN** it exits 0 and prints only the build lines, with stage, ID, status and outcome separated by tabs, in their order in `loopfab status`
- **AND** running the command with each of `spec`, `review`, `verify` and `workflow` in place of `build` exits 0 and prints only that stage's lines in their unfiltered order

#### Scenario: No matching runs

- **GIVEN** a recorded build run and no review runs
- **WHEN** the user runs `loopfab status --stage review`
- **THEN** it prints `no review runs recorded` and exits 0

#### Scenario: Invalid stage

- **WHEN** the user runs `loopfab status --stage archive`
- **THEN** it exits 2 and names `spec`, `build`, `review`, `verify` and `workflow` in the refusal

#### Scenario: Stage with an ID

- **WHEN** the user runs `loopfab status a --stage build`
- **THEN** it exits 2 and refuses the combination

#### Scenario: Unfiltered listing remains unchanged

- **GIVEN** a paused build run `a` with outcome `quota` and a paused spec run `b` with outcome `quota`
- **WHEN** the user runs `loopfab status`
- **THEN** it exits 0 and prints `spec`, `b`, `paused`, `quota` as a tab-separated line followed by `build`, `a`, `paused`, `quota` as a tab-separated line

#### Scenario: Empty unfiltered listing remains unchanged

- **GIVEN** no recorded runs
- **WHEN** the user runs `loopfab status`
- **THEN** it prints `no runs recorded` and exits 0
