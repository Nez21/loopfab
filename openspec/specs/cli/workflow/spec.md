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

The built-in `feature` and `fix` workflows SHALL review a published build, revise the build from the findings with a feedback build step and review again. `fix` SHALL archive once the review is `clean` or `incomplete`; `feature` SHALL verify such a build first and archive once verify ends `passed`, `skipped` or `inconclusive`. `feature` SHALL end `done` when archived; `fix` SHALL end `done` when archived or skipped.

#### Scenario: Feature archives

- **WHEN** the build step of `feature` publishes, the review is clean, verify passes, and the archive succeeds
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

### Requirement: Send clusters to the build

When a review step ends with findings and has clusters, the feedback a workflow sends to the next build SHALL list the clusters with their causes, fix directions and member findings.

#### Scenario: Clustered feedback

- **WHEN** a review step with clusters routes `findings` to a feedback build
- **THEN** the build's feedback lists each cluster before its member findings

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

### Requirement: Send failed scenarios to the build

A verify step that ends `failed` SHALL set the workflow feedback to the failed scenarios: for each, its capability, requirement and scenario name, whether it passed before the change, the scenario text, and the observed failure message. It SHALL then list each regression as an earlier acceptance test that now fails, with its token and failure message. The feedback SHALL NOT include the test files or their contents.

#### Scenario: Failed scenario feedback

- **WHEN** a verify step ends `failed` and routes to a feedback build step
- **THEN** that build's prompt names the failed scenario with its text and failure message and contains no test source

#### Scenario: Regression feedback

- **WHEN** a verify step ends `failed` with only a regression for `sc:aaaaaaaa`
- **THEN** that build's prompt names `sc:aaaaaaaa` as an earlier acceptance test that now fails, with its failure message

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

### Requirement: Approve dependency changes

When `dependencies.changes` is `approve` and a build step publishes a build that lists changed dependency files, the workflow SHALL wait for approval before following the build's route, as at an approval gate: it SHALL show the branch, the commit and the changed files, and pause with exit 6 unless a terminal can ask in place. The wait SHALL be recorded as a gate step and SHALL NOT count against `maxSteps`.

#### Scenario: Waits without a terminal

- **GIVEN** `dependencies.changes: approve`
- **WHEN** a build step publishes a build that changed `pnpm-lock.yaml` and no terminal is attached
- **THEN** the workflow pauses with exit 6 and prints the branch, the commit, `pnpm-lock.yaml` and how to reply with `--answers`

#### Scenario: Allowed

- **GIVEN** `dependencies.changes: allow`
- **WHEN** a build step publishes a build that changed key files
- **THEN** the workflow follows the build's route without waiting

### Requirement: Decide dependency changes with a reply

A reply of `yes` SHALL record `approved` and follow the build's route. A blank reply SHALL keep the workflow waiting. Any other reply SHALL record `rejected`, become the workflow feedback, and run a revision of the same build.

#### Scenario: Approved

- **WHEN** the user reruns with `--answers` holding `yes`
- **THEN** the gate records `approved` with the commit and the workflow follows the build step's route

#### Scenario: Rejected with a reason

- **WHEN** the reply is `use the built-in util.styleText instead of kleur`
- **THEN** the build is revised with that reason as feedback, and the workflow waits again if the revision still changes key files

### Requirement: Summarize verify scenarios

A verify step summary SHALL include the number of scenarios declared not testable when that number is nonzero. Otherwise its summary SHALL remain unchanged.

#### Scenario: A scenario is not testable

- **WHEN** a verify step has one passing scenario and one not-testable scenario
- **THEN** its summary says `passed, 1 of 2 scenario(s) passed, 1 not testable`

#### Scenario: No scenario is not testable

- **WHEN** a verify step has one passing scenario and one failing scenario
- **THEN** its summary says `failed, 1 of 2 scenario(s) passed`

### Requirement: Merge acceptance tests at archive

An archive step SHALL pass the archive station the tests of the workflow's latest verify step when that step ended `passed`, read from its verify record, with its added and retired files and the `tests` commit message. With no verify step, or when the latest one ended otherwise, it SHALL pass no tests.

#### Scenario: Feature merges its tests

- **WHEN** a `feature` workflow's verify step passes with one test file and the archive step runs
- **THEN** the build branch holds that test file and the archive step ends `archived`

#### Scenario: Fix has no tests

- **WHEN** a `fix` workflow with no verify step reaches its archive step
- **THEN** no tests are merged

#### Scenario: Retired file removed at archive

- **WHEN** the passed verify step retired one file and the archive step runs
- **THEN** the build branch lacks that file and the step summary says one acceptance test file was removed

### Requirement: Stop a verify loop that makes no progress

Each verify step SHALL record its failing count: the scenarios with verdict `fail`, plus the regressions, plus the `critical` and `high` conformance findings; or 0 when the step doesn't end `failed`. When a verify step ends `failed` and the previous verify step of the same run also ended `failed` with a failing count no higher than the new one, the workflow SHALL end `stalled` with exit 4. The note SHALL name both counts. `loopfab status` SHALL show each verify step's failing count.

#### Scenario: Repair doesn't reduce failures

- **GIVEN** a verify step that ended `failed` with 2 failing scenarios
- **WHEN** the next verify step ends `failed` with 2 failing scenarios
- **THEN** the workflow ends `stalled` with exit 4 and the note names both counts

#### Scenario: Repair reduces failures

- **GIVEN** a verify step that ended `failed` with 2 failing scenarios
- **WHEN** the next verify step ends `failed` with 1 failing scenario
- **THEN** the workflow takes the step its routes name

#### Scenario: New loop after a passed verify

- **GIVEN** a verify step that ended `passed` and a later build from review findings
- **WHEN** the next verify step ends `failed`
- **THEN** the workflow takes the step its routes name

#### Scenario: Conformance finding left in place

- **GIVEN** a verify step that ended `failed` with one `high` conformance finding
- **WHEN** the next verify step ends `failed` with the same finding
- **THEN** the workflow ends `stalled`

### Requirement: Tell the build how to dispute

The feedback of a verify step that ends `failed` SHALL list each dispute ruling of that step with its reason, then explain that the build may dispute a failed scenario in `.loopfab-build/disputes.md` with a quote from the scenario, and give the line format.

#### Scenario: Dispute instructions

- **WHEN** a verify step ends `failed` and routes to a feedback build step
- **THEN** that build's prompt explains `.loopfab-build/disputes.md` and its line format

#### Scenario: Ruled code-wrong

- **WHEN** a verify step ends `failed` after ruling a dispute on `sc:aaaaaaaa` `code-wrong`
- **THEN** that build's prompt names the ruling and its reason

### Requirement: Pass build disputes to verify

A build step record SHALL keep the disputes text of its published outcome. A verify step SHALL receive the disputes text of the latest build step since the previous verify step that kept one, if any.

#### Scenario: Repair disputes a scenario

- **WHEN** a repair build publishes with a disputes file, the review ends `clean`, and the verify step runs
- **THEN** the verify step receives that file's text

#### Scenario: Fix after a disputing repair

- **GIVEN** a repair build that published with a disputes file
- **WHEN** the review ends `findings`, a fix build publishes without a disputes file, and the verify step runs
- **THEN** the verify step receives the repair build's disputes text

#### Scenario: Disputes already ruled

- **GIVEN** a build that published with a disputes file and a verify step after it
- **WHEN** a later build publishes without a disputes file and the verify step runs again
- **THEN** the verify step receives no disputes

### Requirement: Clarify a disputed plan

The built-in `feature` workflow SHALL route the verify outcome `plan-disputed` to a `clarify` spec step with `feedback: true` and `maxRuns: 1`, which routes `published` to `build`. A verify step that ends `plan-disputed` SHALL set the feedback to each `spec-ambiguous` dispute: the scenario's capability, requirement and name, its text, the builder's quote and reason, and the ruling reason.

#### Scenario: Ambiguous scenario

- **WHEN** verify ends `plan-disputed` in `feature`
- **THEN** the `clarify` step revises the spec with the dispute as feedback, and the build runs again on the new spec

#### Scenario: Build after clarify publishes

- **GIVEN** a build was published before `clarify`
- **WHEN** the build on the clarified spec passes its check
- **THEN** `loopfab/build/<id>` points at the new build, whose parent is the clarified spec commit

### Requirement: Send conformance findings with verify feedback

The feedback of a verify step that ends `failed` SHALL list every conformance finding after the failed scenarios and regressions, with its severity, requirement, message and location.

#### Scenario: Conformance feedback

- **WHEN** a verify step ends `failed` with a `high` conformance finding about an unfinished task
- **THEN** that build's prompt names the task with the finding's message

### Requirement: Review before verify in feature

The built-in `feature` SHALL review each published build before it verifies it. Review `clean` and `incomplete` SHALL go to verify, and `findings` to a `fix` feedback build step that returns to the review. Verify `passed`, `skipped` and `inconclusive` SHALL go to archive; `failed` SHALL go to a `repair` feedback build step with `maxRuns: 2` that returns to the review. `feature` SHALL allow 12 stage runs.

#### Scenario: Clean review goes to verify

- **WHEN** the review step of `feature` ends `clean`
- **THEN** the verify step runs on the reviewed build commit

#### Scenario: Review findings in feature

- **WHEN** the review step of `feature` ends `findings`
- **THEN** the `fix` step builds with the findings as feedback and the review runs again on the new commit, with no verify step in between

#### Scenario: Acceptance fails in feature

- **WHEN** the verify step of `feature` ends `failed`
- **THEN** the `repair` step builds with the failed scenarios as feedback, and the review runs on the new commit before verify runs again

#### Scenario: Feature step budget

- **WHEN** a `feature` run without a `feature` workflow in the config has used 12 stage runs and another step is due
- **THEN** the workflow ends `budget-exhausted` and exits 4

### Requirement: Wait at a gate only for matching changes

A gate with `when.paths` SHALL compare the workflow base with the commit it would approve, counting added, changed and deleted files and both names of a renamed file. When a file matches, the gate SHALL wait like any other and name the matching files. When none matches, it SHALL record `skipped` with the commit and follow its `approved` route without asking.

#### Scenario: Matching change

- **GIVEN** a gate with `when.paths: ["migrations/"]`
- **WHEN** it is reached with a build that adds `migrations/002.sql` and no terminal is attached
- **THEN** the workflow pauses with exit 6 and prints the branch, the commit and `migrations/002.sql`

#### Scenario: No matching change

- **GIVEN** the same gate
- **WHEN** it is reached with a build that changes only `src/app.ts`
- **THEN** the gate is recorded as `skipped` and the workflow follows the `approved` route

#### Scenario: Earlier step made the change

- **GIVEN** the same gate, a build that added `migrations/002.sql` and a later fix that changed only `src/app.ts`
- **WHEN** the gate is reached with the fix
- **THEN** the workflow waits and names `migrations/002.sql`

#### Scenario: Paused gate continues

- **GIVEN** a workflow paused at such a gate
- **WHEN** it is rerun with `--answers` holding `yes`
- **THEN** the gate records `approved` and the workflow follows the `approved` route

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

### Requirement: Start a build over

A build step without `feedback` that runs after the workflow published a build SHALL start from the latest published spec commit, or the workflow base without one, and SHALL replace that build on `loopfab/build/<id>`. A build branch that the workflow did not publish, or that moved since, SHALL end the step as `branch-conflict`.

#### Scenario: Branch from outside the workflow

- **GIVEN** `loopfab/build/<id>` exists and the workflow has published no build
- **WHEN** its first build step passes the check
- **THEN** the step ends `branch-conflict` and the branch is unchanged
