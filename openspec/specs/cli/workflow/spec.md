# cli/workflow Specification

## Purpose

Let a user run an issue through a workflow of spec and build steps routed by outcome, bounded by a step budget, paused on quota or questions, and continued by rerunning.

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
