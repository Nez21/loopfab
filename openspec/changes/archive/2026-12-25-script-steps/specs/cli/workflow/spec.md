# Spec Delta

## ADDED Requirements

### Requirement: Run script steps

A script step SHALL run its command with the script station on the latest published build commit of the workflow, and route `passed` or `failed`. It SHALL NOT change that commit or its branch. With no published build the workflow SHALL stop with a note naming the step. When the station fails, the command SHALL exit 1 and a rerun SHALL run the step again. `maxRuns` SHALL limit a script step as it limits a stage step.

#### Scenario: Audit passes

- **GIVEN** a workflow that routes review `clean` to `audit` and audit `passed` to verify
- **WHEN** the audit command exits 0 on the reviewed build
- **THEN** verify runs on that same build commit

#### Scenario: Nothing built

- **WHEN** a script step is due and no build was published
- **THEN** the workflow stops and the note names the step

#### Scenario: Audit keeps failing

- **GIVEN** a script step with `maxRuns: 2` whose `failed` route leads to a build step that returns to it
- **WHEN** the command failed twice and the step is due again
- **THEN** the workflow ends `budget-exhausted` with exit 4 and the note names the step

### Requirement: Send failed commands to the build

When a script step ends `failed`, the workflow feedback SHALL name the step, the command that failed and its exit code or timeout, and hold the end of its stdout and stderr. The next build step with `feedback: true` SHALL receive it.

#### Scenario: Audit finds a vulnerable package

- **WHEN** the `audit` step exits 1 and routes `failed` to a feedback build
- **THEN** that build's prompt names `audit`, its command and exit code 1, and holds the audit output

#### Scenario: Passed command keeps earlier feedback

- **WHEN** a script step ends `passed`
- **THEN** the workflow feedback is unchanged

### Requirement: Report script steps

`loopfab status <id>` SHALL show each script step with its outcome and, when it failed, its exit code or that it timed out. When a workflow ends at a failed script step, `loopfab run` SHALL also print the end of the command's output.

#### Scenario: Unrouted failure

- **WHEN** a script step without a `failed` route exits 3
- **THEN** `loopfab run` exits 4 and prints the step, exit code 3 and the end of the output
- **AND** `loopfab status <id>` shows the step as failed with exit code 3

## MODIFIED Requirements

### Requirement: Bound and pause workflows

A workflow SHALL run at most `maxSteps` stage runs (default 10) and end as `budget-exhausted` with exit 4 when another step is due. Spec, build, review, verify and script steps SHALL count as stage runs. `quota` SHALL pause the workflow with exit 3 and questions with exit 5; a rerun SHALL continue the paused step, passing `--answers` to it. A stage failure SHALL exit 1 and a rerun SHALL retry the same step.

#### Scenario: Revise loop exhausts the budget

- **WHEN** build and revise keep failing and the workflow has used its steps
- **THEN** it ends `budget-exhausted` and exits 4

#### Scenario: Quota during the build

- **WHEN** the build step hits quota and the user reruns the command
- **THEN** the same build step continues from its own record without counting another step

#### Scenario: Script steps count

- **GIVEN** a workflow with `maxSteps: 3` that ran a build, a review and a script step
- **WHEN** another script step is due
- **THEN** it ends `budget-exhausted` and exits 4
