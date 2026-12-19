# Spec Delta

## MODIFIED Requirements

### Requirement: Filter recorded runs by stage

`loopfab status --stage <stage>` SHALL list only that stage, with the unfiltered TSV fields and order, or print `no <stage> runs recorded` and exit 0 if empty. Both forms accept `spec`, `build`, `review`, `verify` and `workflow`.

`loopfab status <id> --stage <stage>` SHALL show only the matching top-level section in its usual format and exit 0. A workflow section includes step summaries. If the stage is absent, it SHALL exit 1 with the diagnostic specified below.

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

- **GIVEN** work item `a` has a paused top-level build run with no checks, a spec run and a recorded feedback build round 1
- **WHEN** the user runs `loopfab status a --stage build`
- **THEN** it exits 0 and stdout equals the top-level build section of `loopfab status a`, including `run: a`, `stage: build`, `status: paused` and `history: git log refs/loopfab/runs/build/a`
- **AND** stdout omits `stage: spec` and `feedback build 1:`

#### Scenario: Workflow with an ID

- **GIVEN** work item `a` has a `fix` workflow with a build step record in `fix-build-1` and a top-level build run
- **WHEN** the user runs `loopfab status a --stage workflow`
- **THEN** it exits 0 and stdout equals the workflow section of `loopfab status a`, including `stage: workflow`, `workflow: fix` and the summary line with `history: git log refs/loopfab/runs/fix-build-1/a`
- **AND** stdout omits `step build (fix-build-1):` and `stage: build`

#### Scenario: Known ID with no run in the selected stage

- **GIVEN** work item `a` has a build run and no review run
- **WHEN** the user runs `loopfab status a --stage review`
- **THEN** it exits 1, writes `no review run recorded for a` to stderr and leaves stdout empty

#### Scenario: Unknown ID with stage selection

- **GIVEN** the repository has a build run for `a` and no runs for `missing`
- **WHEN** the user runs `loopfab status missing --stage build`
- **THEN** it exits 1, writes `no run recorded for missing` to stderr and leaves stdout empty

#### Scenario: Unfiltered listing remains unchanged

- **GIVEN** a paused build run `a` with outcome `quota` and a paused spec run `b` with outcome `quota`
- **WHEN** the user runs `loopfab status`
- **THEN** it exits 0 and prints `spec`, `b`, `paused`, `quota` as a tab-separated line followed by `build`, `a`, `paused`, `quota` as a tab-separated line

#### Scenario: Empty unfiltered listing remains unchanged

- **GIVEN** no recorded runs
- **WHEN** the user runs `loopfab status`
- **THEN** it prints `no runs recorded` and exits 0
