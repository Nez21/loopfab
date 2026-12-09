# cli/workflow Specification

## Purpose

Let a user run an issue through a workflow of spec, build, review, approval and archive steps routed by outcome, bounded by a step budget, paused on quota or questions, and continued by rerunning.

## Requirements

### Requirement: Run a workflow over the stages

`loopfab run <workflow> <issue>` SHALL run the workflow's steps in order, starting at its start step. Each step SHALL run its stage with a fresh stage record and route the stage's outcome to the next step, `done` or `stop`; an outcome without a route SHALL stop the workflow. A build step after a published spec SHALL build the committed change on the latest spec commit. A spec step with `feedback` SHALL revise the latest published spec with the feedback of the latest build.

#### Scenario: Feature workflow done

- **WHEN** the spec step publishes and the build step publishes
- **THEN** the command exits 0 and `loopfab/build/<id>` has the spec commit as its parent

#### Scenario: Build shows the spec was wrong

- **WHEN** the build step ends `check-failed` and routes to a feedback step
- **THEN** the spec is revised with the failed check's output, `loopfab/spec/<id>` moves to the revision, and the next build starts from it

#### Scenario: Unrouted outcome

- **WHEN** the spec step ends `review-failed` and the step has no route for it
- **THEN** the workflow stops and the command exits 4

### Requirement: Bound and pause workflows

A workflow SHALL run at most `maxSteps` stage runs (default 6) and end as `budget-exhausted` with exit 4 when another step is due. `quota` SHALL pause the workflow with exit 3 and questions with exit 5; a rerun SHALL continue the paused step, passing `--answers` to it. A stage failure SHALL exit 1 and a rerun SHALL retry the same step.

#### Scenario: Revise loop exhausts the budget

- **WHEN** build and revise keep failing and the workflow has used its steps
- **THEN** it ends `budget-exhausted` and exits 4

#### Scenario: Quota during the build

- **WHEN** the build step hits quota and the user reruns the command
- **THEN** the same build step continues from its own record without counting another step

### Requirement: Keep a workflow run consistent

The command SHALL record each workflow run at `refs/loopfab/runs/workflow/<id>` with its name, base, issue and steps. A new run SHALL need a clean worktree and no `loopfab/spec/<id>` or `loopfab/build/<id>` branch. A rerun SHALL refuse with exit 2, before any VM starts, a finished workflow, another workflow name, or a changed issue.

#### Scenario: Another workflow for a recorded run

- **WHEN** run `a` was started with `feature` and the user runs `loopfab run fix a.md`
- **THEN** the command exits 2 and names the recorded workflow

### Requirement: Wait for approval at a gate

A workflow step MAY be an approval gate. The gate SHALL name the latest published branch and commit of the workflow and wait for a decision, pausing the workflow with exit 6 unless a terminal can ask in place. Each decision SHALL be recorded with the commit it decided on. Gates SHALL NOT count against `maxSteps`.

#### Scenario: Gate waits without a terminal

- **WHEN** a gate is reached and no terminal is attached
- **THEN** the workflow pauses with exit 6 and prints the branch, commit and how to reply with `--answers`

#### Scenario: Nothing to approve

- **WHEN** a gate is reached before any step has published
- **THEN** the workflow ends `stop` and exits 4

### Requirement: Decide a gate with a reply

A reply of `yes` SHALL record `approved`; a blank reply SHALL keep the gate waiting; any other reply SHALL record `rejected` and become the feedback of the next spec step with `feedback: true`.

#### Scenario: Approved

- **WHEN** the user reruns with `--answers` holding `yes`
- **THEN** the gate records `approved` with the commit and the workflow follows the `approved` route

#### Scenario: Rejected with a reason

- **WHEN** the reply is a reason other than `yes` and `rejected` routes to a feedback spec step
- **THEN** the spec is revised with the reason

### Requirement: Archive the built change

A workflow step `{ tool: archive }` SHALL run the archive station on the latest published build commit of the workflow and route its outcome: `archived`, `skipped`, `archive-failed`, `invalid-candidate` or `branch-conflict`. With no published build the workflow SHALL stop with a note. Tool steps SHALL NOT count against `maxSteps`.

#### Scenario: Nothing built

- **WHEN** an archive step is due and no build step published
- **THEN** the workflow stops with a note naming the step

### Requirement: Built-in workflows archive

The built-in `feature` and `fix` workflows SHALL review a published build, revise the build from the findings with a feedback build step and review again, and archive once the review is `clean` or `incomplete`. `feature` SHALL end `done` when archived; `fix` SHALL end `done` when archived or skipped.

#### Scenario: Feature archives

- **WHEN** the build step of `feature` publishes, the review is clean, and the archive succeeds
- **THEN** `loopfab/build/<id>` points at the archive commit, the workflow ends `done`, and the command exits 0

#### Scenario: Fix without a change folder

- **WHEN** `fix` builds an issue, the review is clean, and the build commit has no change folder
- **THEN** the archive step ends `skipped` and the workflow ends `done`

#### Scenario: Review finds a problem

- **WHEN** the review of `fix` ends `findings`
- **THEN** a feedback build step revises the build and the review runs again on the new commit

### Requirement: Review the latest build in a workflow

A workflow step `{ stage: review }` SHALL review the workflow's latest published build, from the latest published spec commit (or the workflow base without one) to the latest build commit, with the review rules and settings at the workflow base. It SHALL route `clean`, `findings` or `incomplete`; `quota` SHALL pause the workflow. A `findings` outcome SHALL become the workflow feedback, listing each kept finding with its location. With no published build the workflow SHALL stop with a note.

#### Scenario: Findings go back to the build

- **WHEN** the review step ends `findings` and routes to a build step with `feedback`
- **THEN** that build's prompt lists the findings

#### Scenario: Nothing built to review

- **WHEN** a review step is due and no build step published
- **THEN** the workflow stops with a note naming the step

### Requirement: Revise the build from feedback

A build step with `feedback: true` SHALL start from the latest published build commit, add the workflow feedback to its prompt, and move `loopfab/build/<id>` forward when it publishes. Without a published build or feedback the workflow SHALL stop with a note.

#### Scenario: Fix after review

- **WHEN** a feedback build step publishes after a review with findings
- **THEN** `loopfab/build/<id>` points at a commit whose parent is the reviewed build commit

### Requirement: Send conformance findings to the build

A workflow review step SHALL pass the spec adapter's conformance description, and a `findings` outcome SHALL list conformance findings in the workflow feedback after the code findings.

#### Scenario: Conformance feedback

- **WHEN** a review step finds an unfinished task and routes to a feedback build step
- **THEN** that build's prompt names the task

### Requirement: Send clusters to the build

When a review step ends with findings and has clusters, the feedback a workflow sends to the next build SHALL list the clusters with their causes, fix directions and member findings.

#### Scenario: Clustered feedback

- **WHEN** a review step with clusters routes `findings` to a feedback build
- **THEN** the build's feedback lists each cluster before its member findings
