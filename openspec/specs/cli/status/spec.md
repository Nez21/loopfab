# cli/status Specification

## Purpose

Let a user see the runs recorded in their repository and the state, outcome and history of one run.

## Requirements

### Requirement: Show recorded runs

`loopfab status` SHALL list each recorded run of every stage with its stage, ID, status and outcome summary. `loopfab status <id>` SHALL show every stage's run with that ID: its status, base, checkpoint, checks and outcome, the Git commands that show its history and check output, and for a spec run its planning progress, pending questions, any final review results, and the blocker and major findings left on the current candidate. An ID with no run in any stage SHALL exit 1.

#### Scenario: List runs

- **GIVEN** a paused build run `a` and a finished spec run `b`
- **WHEN** the user runs `loopfab status`
- **THEN** both runs are listed with their stages and statuses

#### Scenario: Pending questions

- **GIVEN** a spec run `a` paused with questions
- **WHEN** the user runs `loopfab status a`
- **THEN** the questions are shown

#### Scenario: Brainstorm awaiting alignment

- **GIVEN** a spec run paused after Goldfish contributed to the brief
- **WHEN** the user runs `loopfab status a` for that run
- **THEN** it shows the brief or its recorded location and the pending question without suggesting that the draft passed validation

#### Scenario: Optional final review progress

- **GIVEN** a spec run paused during final review
- **WHEN** the user runs `loopfab status a` for that run
- **THEN** it shows the candidate and completed and pending stages, distinct from reports on older candidates

#### Scenario: Failed final review

- **GIVEN** a spec run that ended `review-failed` with a major finding on its last candidate
- **WHEN** the user runs `loopfab status a`
- **THEN** it shows the finding's severity, reviewers, location and message, and omits nits and findings on older candidates

#### Scenario: Unknown run

- **WHEN** the user runs `loopfab status missing`
- **THEN** the command exits 1 and says no run is recorded

### Requirement: Show workflow runs

`loopfab status` SHALL list workflow runs next to stage runs, with stage `workflow`. For a workflow run, `loopfab status <id>` SHALL show the workflow name, status and base, and each step with its stage, outcome and the Git command that shows the step's stage record. It SHALL then print the stage record of each spec, build, verify and review step that has one, under the heading `step <step> (<namespace>):`, with a history command that names the step's namespace.

#### Scenario: Workflow run

- **GIVEN** a `feature` workflow run `a` whose build step is paused on quota
- **WHEN** the user runs `loopfab status a`
- **THEN** it lists the spec step as published and the build step as in progress, each with its history command

#### Scenario: Verify step of a workflow run

- **GIVEN** a `feature` workflow run `a` whose verify step recorded a passed outcome in namespace `feature-verify`
- **WHEN** the user runs `loopfab status a`
- **THEN** it prints the verify record under `step verify (feature-verify):` with the history command `git log refs/loopfab/runs/feature-verify/a`

### Requirement: Show approval gates

For a workflow run, `loopfab status <id>` SHALL show a gate step with its decision and commit, or as waiting with the branch and commit it waits on.

#### Scenario: Waiting gate

- **GIVEN** a workflow run `a` paused at a gate after the spec published
- **WHEN** the user runs `loopfab status a`
- **THEN** the gate step shows it is waiting for approval of `loopfab/spec/a` at the spec commit

### Requirement: Show review runs

`loopfab status` SHALL list review runs with stage `review` and their outcome. `loopfab status <id>` SHALL show a review run's status, base, head, grouping, each group with its files and rounds, and the anchored findings.

#### Scenario: Paused review

- **GIVEN** a review run `a` paused on quota after one of two groups
- **WHEN** the user runs `loopfab status a`
- **THEN** it shows the review as paused with one group done and one pending

### Requirement: Show filtered findings of a review

`loopfab status <id>` for a review SHALL list each dropped finding with its location, the filter's reason and the location of the quoted evidence, and SHALL show the number of rejected drop proposals.

#### Scenario: Dropped finding

- **GIVEN** a finished review whose filter dropped a finding
- **WHEN** the user runs `loopfab status <id>`
- **THEN** the review details list the dropped finding with its reason and evidence location

### Requirement: Show feedback builds

`loopfab status <id>` SHALL show each recorded feedback build round of the work item after its build, under a heading naming the round.

#### Scenario: Two feedback rounds

- **WHEN** the work item has a build and feedback rounds 1 and 2
- **THEN** status shows the build, then `feedback build 1:` and `feedback build 2:` sections with their build details

### Requirement: Show clusters of a review

`loopfab status <id>` SHALL show a review's clusters, with their member findings, when the review has them.

#### Scenario: Status of a clustered review

- **WHEN** the user runs `loopfab status` for a finished review with clusters
- **THEN** the output lists each cluster and its member findings

### Requirement: Show verify runs

`loopfab status` SHALL list verify runs with stage `verify` and their outcome. `loopfab status <id>` SHALL show a verify run's status, base, head, plan digest, number of rounds, the last round's verdicts by scenario and the tests branch.

#### Scenario: Failed verify

- **GIVEN** a verify run `a` whose last round failed one scenario
- **WHEN** the user runs `loopfab status a`
- **THEN** it shows the verify run as finished with that scenario as `[fail]`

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
