# cli/verify Specification

## Purpose

`loopfab verify <id>` runs the verify station on a published build: it resolves the acceptance settings, runs the hidden acceptance tests against the build, prints a verdict per scenario and exits with the outcome.

## Requirements

### Requirement: Verify a published build

`loopfab verify <id>` SHALL verify the tip of `loopfab/build/<id>` against the build run's recorded base with the acceptance settings read from that base, record the run under `refs/loopfab/runs/verify/<id>`, and publish accepted tests on `loopfab/verify/<id>`. It SHALL NOT need a clean worktree.

#### Scenario: Verify a build

- **GIVEN** a published build of a spec change
- **WHEN** the user runs `loopfab verify <id>`
- **THEN** the run is recorded under `refs/loopfab/runs/verify/<id>`

### Requirement: Refuse verify before any VM starts

`loopfab verify <id>` SHALL exit 2 before any VM starts when the work item has no build record or no build branch, when `OPENAI_API_KEY`, the model, the agent image or the acceptance command is missing, or when git has no user name and email.

#### Scenario: Nothing built

- **WHEN** the work item has no build branch
- **THEN** the CLI exits 2 and says the work item has no published build

#### Scenario: No acceptance command

- **WHEN** neither `--acceptance` nor `verify.acceptance.command` is set
- **THEN** the CLI exits 2 and names both

### Requirement: Print scenario verdicts

`loopfab verify <id>` SHALL print the outcome, then one line per planned scenario with its verdict, capability, requirement, scenario name and token, the verdict's reason when there is one and the failure message below it. It SHALL list tests whose token names no planned scenario, and the tests branch and commit when tests were published.

#### Scenario: Failing scenario

- **GIVEN** a build that does not deliver one of two scenarios
- **WHEN** the user runs `loopfab verify <id>`
- **THEN** the output says `failed`, lists that scenario as `[fail]` with its failure message and the other as `[pass]`, and names `loopfab/verify/<id>`

### Requirement: Exit with the verify outcome

`loopfab verify <id>` SHALL exit 0 when the outcome is `passed` or `skipped`, 3 on quota, 1 on a stage failure, and 4 for every other outcome.

#### Scenario: Passed

- **WHEN** every scenario passes
- **THEN** the CLI exits 0

#### Scenario: Inconclusive

- **WHEN** a test for an added scenario already passes on the base commit
- **THEN** the CLI exits 4

#### Scenario: Quota

- **WHEN** the verify agent hits quota
- **THEN** the CLI exits 3 and says to rerun the command to continue

### Requirement: Print regressions

`loopfab verify <id>` and `loopfab status <id>` SHALL print one `[regression] <token>` line per regression after the scenario lines, with its failure message below it. The verify summary SHALL append `, N regression(s)` when there is any.

#### Scenario: Regression

- **GIVEN** a verify outcome with a regression for `sc:aaaaaaaa`
- **WHEN** the result is printed
- **THEN** the output has `[regression] sc:aaaaaaaa` with the failure message below it, and the summary ends with `, 1 regression(s)`

### Requirement: Print disputes

`loopfab verify` and `loopfab status` SHALL print each dispute as `[dispute] <token> <ruling>` with its reason or detail indented below. The summary SHALL add `, N disputed` when there are disputes. `plan-disputed` SHALL exit 4.

#### Scenario: Ruled dispute

- **WHEN** the outcome lists a dispute on `sc:aaaaaaaa` ruled `code-wrong`
- **THEN** the output has `[dispute] sc:aaaaaaaa code-wrong` followed by the indented reason

### Requirement: Print conformance findings

`loopfab verify <id>` SHALL pass the spec adapter's conformance description for `<id>` to the station and print conformance findings after the scenario verdicts under `conformance:`, each with severity, dimension, requirement and message, and the location when there is one. It SHALL print `spec conformance not checked` for a `not-checked` result. `loopfab status <id>` SHALL show the same lines for a verify run.

#### Scenario: Unmet requirement

- **WHEN** verify reports a `high` finding for an unimplemented requirement
- **THEN** the output lists it under `conformance:` with its severity and requirement, and the command exits 4

#### Scenario: Not checked

- **WHEN** the conformance turn writes no valid report
- **THEN** the output says `spec conformance not checked`

### Requirement: Print retired test files

`loopfab verify`, `loopfab status` and the evidence packet SHALL print the retired files of a verify outcome under `retired tests:`, one `- <path>` line each, and print nothing for them when there are none.

#### Scenario: One retired file

- **WHEN** verify retired `apps/cli/src/__tests__/acceptance/old.test.ts`
- **THEN** the output has `retired tests:` followed by `- apps/cli/src/__tests__/acceptance/old.test.ts`
