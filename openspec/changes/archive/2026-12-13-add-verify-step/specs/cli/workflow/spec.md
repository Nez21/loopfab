## ADDED Requirements

### Requirement: Verify the latest build in a workflow

A workflow step `{ stage: verify }` SHALL verify the workflow's latest published build commit from the workflow base with the verify station, using the `verify:` settings at the workflow base and `--acceptance` from `loopfab run`. It SHALL route `passed`, `failed`, `inconclusive`, `blocked`, `skipped`, `plan-failed`, `agent-error`, `invalid-candidate` or `branch-conflict`; `quota` SHALL pause the workflow. With no published build the workflow SHALL stop with a note.

#### Scenario: Nothing built to verify

- **WHEN** a verify step is due and no build step published
- **THEN** the workflow stops with a note naming the step

### Requirement: Keep acceptance tests across verify runs

Every run of the same verify step SHALL use one record at `refs/loopfab/runs/<workflow>-<step>/<id>`, so a later run on a new build reruns the published tests without an agent turn.

#### Scenario: Verify after a repair

- **WHEN** a verify step ends `failed`, a feedback build publishes, and the verify step runs again
- **THEN** the same acceptance tests run on the new build and no verify agent turn runs

### Requirement: Verify before review in feature

The built-in `feature` SHALL verify each published build before its review. `passed`, `skipped` and `inconclusive` SHALL go on to the review; `failed` SHALL go to a `repair` feedback build step with `maxRuns: 2` that returns to verify. A build fixed after review findings SHALL also return to verify.

#### Scenario: Acceptance fails in feature

- **WHEN** the verify step of `feature` ends `failed`
- **THEN** the `repair` step builds with the failed scenarios as feedback and the verify step runs again on the new commit

### Requirement: Send failed scenarios to the build

A verify step that ends `failed` SHALL set the workflow feedback to the failed scenarios: for each, its capability, requirement and scenario name, whether it passed before the change, the scenario text, and the observed failure message. The feedback SHALL NOT include the test files or their contents.

#### Scenario: Failed scenario feedback

- **WHEN** a verify step ends `failed` and routes to a feedback build step
- **THEN** that build's prompt names the failed scenario with its text and failure message and contains no test source

### Requirement: Limit how often a step runs

A stage step MAY set `maxRuns`. When the step is due again after it already ran `maxRuns` times in the workflow run, the workflow SHALL end `budget-exhausted` with exit 4 and a note naming the step.

#### Scenario: Repairs run out

- **WHEN** the `repair` step of `feature` has run twice and verify fails again
- **THEN** the workflow ends `budget-exhausted` and the note names `repair`

### Requirement: Refuse verify steps without an acceptance command

When the workflow has a verify step, `loopfab run` SHALL be refused with exit 2 before any VM starts if neither `--acceptance` nor `verify.acceptance.command` is set, or if a new run finds `loopfab/verify/<id>` already present.

#### Scenario: Feature without an acceptance command

- **WHEN** the user runs `loopfab run feature issue.md` and no acceptance command is configured
- **THEN** the command exits 2 and names `--acceptance` and `verify.acceptance.command`

## MODIFIED Requirements

### Requirement: Bound and pause workflows

A workflow SHALL run at most `maxSteps` stage runs (default 10) and end as `budget-exhausted` with exit 4 when another step is due. Spec, build, review and verify steps SHALL count as stage runs. `quota` SHALL pause the workflow with exit 3 and questions with exit 5; a rerun SHALL continue the paused step, passing `--answers` to it. A stage failure SHALL exit 1 and a rerun SHALL retry the same step.

#### Scenario: Revise loop exhausts the budget

- **WHEN** build and revise keep failing and the workflow has used its steps
- **THEN** it ends `budget-exhausted` and exits 4

#### Scenario: Quota during the build

- **WHEN** the build step hits quota and the user reruns the command
- **THEN** the same build step continues from its own record without counting another step

### Requirement: Built-in workflows archive

The built-in `feature` and `fix` workflows SHALL review a published build, revise the build from the findings with a feedback build step and review again, and archive once the review is `clean` or `incomplete`. `feature` SHALL end `done` when archived; `fix` SHALL end `done` when archived or skipped.

#### Scenario: Feature archives

- **WHEN** the build step of `feature` publishes, verify passes, the review is clean, and the archive succeeds
- **THEN** `loopfab/build/<id>` points at the archive commit, the workflow ends `done`, and the command exits 0

#### Scenario: Fix without a change folder

- **WHEN** `fix` builds an issue, the review is clean, and the build commit has no change folder
- **THEN** the archive step ends `skipped` and the workflow ends `done`

#### Scenario: Review finds a problem

- **WHEN** the review of `fix` ends `findings`
- **THEN** a feedback build step revises the build and the review runs again on the new commit
