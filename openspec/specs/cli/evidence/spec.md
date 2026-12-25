# cli/evidence Specification

## Purpose

Print a Markdown evidence packet for a workflow run, built on demand from its run records and host Git, so a reviewer can judge the result without reading every step.

## Requirements

### Requirement: Print the evidence packet of a workflow run

`loopfab evidence <id>` SHALL print a Markdown packet for the recorded workflow run of the work item and exit 0. The packet SHALL start with a header naming the workflow, the run status, its end when it has one, the base commit, the build branch with the latest build or archive commit, and the change size from `git diff --shortstat` between them, followed by `## Scenarios`, `## Review` and `## Loop`. An ID with no workflow run SHALL exit 1, and outside a Git repository the command SHALL exit 2.

#### Scenario: Finished feature run

- **GIVEN** a `feature` run of `fix-widget` that ended `done` with build commit `c1`
- **WHEN** the user runs `loopfab evidence fix-widget`
- **THEN** the packet names the workflow, `end: done`, `loopfab/build/fix-widget c1` and the change size, and the command exits 0

#### Scenario: Unknown run

- **WHEN** the user runs `loopfab evidence missing`
- **THEN** the command prints `no workflow run recorded for missing` and exits 1

### Requirement: List scenario results in the packet

`## Scenarios` SHALL show the latest verify step's outcome and, from its last round, each scenario's verdict line with its message, each regression and each dispute with its ruling. Without a verify step it SHALL say `no verify step`.

#### Scenario: Verified run

- **GIVEN** the latest verify step passed two scenarios
- **WHEN** the packet is printed
- **THEN** `## Scenarios` shows `outcome: passed` and a `[pass]` line for each scenario

#### Scenario: No verify step

- **GIVEN** a `fix` run
- **WHEN** the packet is printed
- **THEN** `## Scenarios` says `no verify step`

### Requirement: List review results in the packet

`## Review` SHALL show the latest review step's outcome and its findings. Without a review step it SHALL say `no review step`.

#### Scenario: Clean review

- **GIVEN** the latest review step ended clean
- **WHEN** the packet is printed
- **THEN** `## Review` shows the clean outcome

### Requirement: Log the loop in the packet

`## Loop` SHALL list every step in order with its stage and outcome, then count the builds, the builds after the first, the verify runs and how many failed, the review runs and how many had findings, and the approvals and rejections at gates.

#### Scenario: Repaired run

- **GIVEN** a run with steps spec, build, verify failed, repair, verify passed, review clean, archive
- **WHEN** the packet is printed
- **THEN** `## Loop` lists the seven steps and counts `builds: 2 (1 after feedback)` and `verify runs: 2 (1 failed)`

### Requirement: Count commits made outside loopfab

When the run has a build or archive commit, the packet header SHALL show `outside commits: N` after the change size, where N is the number of commits on the build branch after that latest recorded commit. When the branch does not exist it SHALL show `outside commits: branch missing`, and when the recorded commit is not an ancestor of the branch tip it SHALL show `outside commits: branch rewritten`.

#### Scenario: A commit added after the run

- **GIVEN** a finished run whose latest recorded commit is `c1`, and one more commit on `loopfab/build/fix-widget` on top of `c1`
- **WHEN** the user runs `loopfab evidence fix-widget`
- **THEN** the header shows `outside commits: 1`

#### Scenario: Untouched branch

- **GIVEN** a finished run whose build branch is still at its latest recorded commit
- **WHEN** the packet is printed
- **THEN** the header shows `outside commits: 0`

#### Scenario: Rewritten branch

- **GIVEN** the build branch was reset to a commit that does not contain the latest recorded commit
- **WHEN** the packet is printed
- **THEN** the header shows `outside commits: branch rewritten`

#### Scenario: Deleted branch

- **GIVEN** the build branch was deleted
- **WHEN** the packet is printed
- **THEN** the header shows `outside commits: branch missing`

### Requirement: Count branch conflicts in the loop

`## Loop` SHALL count the steps that ended `branch-conflict` as `branch conflicts: N`, after the approvals.

#### Scenario: A conflicting step

- **GIVEN** a run with one build step that ended `branch-conflict`
- **WHEN** the packet is printed
- **THEN** `## Loop` shows `branch conflicts: 1`

### Requirement: Count script runs in the loop

When a workflow run has script steps, `## Loop` SHALL count the script runs and how many failed. Without script steps it SHALL print no such line.

#### Scenario: Audit repaired once

- **WHEN** the packet covers a run whose `audit` step failed once and then passed
- **THEN** `## Loop` holds `script runs: 2 (1 failed)`

#### Scenario: No script steps

- **WHEN** the run has no script step
- **THEN** `## Loop` holds no `script runs` line
