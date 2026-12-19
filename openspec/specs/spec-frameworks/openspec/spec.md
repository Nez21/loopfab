# spec-frameworks/openspec Specification

## Purpose

Draft and check OpenSpec changes inside the guest, reading the pinned OpenSpec CLI's JSON output into bounded problems the agent can repair.

## Requirements

### Requirement: Draft one OpenSpec change

The OpenSpec adapter SHALL apply the brainstorming decision rule before drafting `openspec/changes/<id>/`. When brainstorming is needed, it SHALL route clarification, readiness and alignment through the Loopfab interview and carry the agreed brief into upstream EGM drafting and native OpenSpec proposal creation. It SHALL publish only native artifacts and SHALL NOT implement the change.

#### Scenario: Draft prompt

- **WHEN** the adapter drafts work item `fix-widget`
- **THEN** the folder is `openspec/changes/fix-widget` and the prompt names the change, installed skills and issue body

#### Scenario: Planning decisions live in OpenSpec

- **WHEN** the user aligns on the EGM brief and proceeds to drafting
- **THEN** settled decisions go into the applicable native artifacts and the intermediate brief is not published

### Requirement: Pass only valid and complete changes

The adapter's check SHALL run `openspec validate <id> --strict --json` and `openspec status --change <id> --json` without network access. A draft SHALL pass only when validation reports the change valid with no issues and status reports every planned artifact present.

#### Scenario: Validation issues

- **WHEN** validation reports the change invalid
- **THEN** every reported issue becomes a problem carrying its message and, when given, its path

#### Scenario: Missing artifacts

- **WHEN** validation passes but status lists a planned artifact with no file
- **THEN** that artifact becomes a problem naming its expected path

#### Scenario: Missing change

- **WHEN** validation does not report the change at all
- **THEN** the result is a single problem saying the change folder was not found

### Requirement: Supply OpenSpec in the agent image

The image SHALL include the pinned OpenSpec CLI with telemetry and update checks disabled, its generated proposal skill, and the pinned upstream EGM skills and resources used by the workflow.

#### Scenario: Offline check

- **WHEN** a VM with no network runs the adapter's check on a valid change
- **THEN** the check finishes without network and reports no problems

#### Scenario: Offline skill access

- **WHEN** an Elephant or Goldfish session boots the image
- **THEN** it can read the upstream resources without installing a plugin or fetching instructions

### Requirement: Require Goldfish review for EGM drafts

When brainstorming is needed, the adapter SHALL use the fresh-context Goldfish review prescribed by `egm-brainstorm` on the confirmed working hypothesis. Only an explicit final review request SHALL invoke `egm-review` in uninterrupted mode after validation. It SHALL cover all five upstream stages. The upstream skills SHALL define the reviewer roles and instructions.

#### Scenario: Structural validation succeeds

- **WHEN** a draft passes OpenSpec validation
- **THEN** the station runs independent final review only if it was requested

#### Scenario: Confirm the working hypothesis

- **WHEN** the user confirms readiness
- **THEN** the Elephant runs the upstream brainstorming Goldfish in parallel, synthesizes a brief and asks the user to align before drafting

#### Scenario: Request final review

- **WHEN** a validated draft has final review selected
- **THEN** the wrapper supplies a temporary review document with a clear implementation-plan boundary and invokes the upstream five-stage workflow
- **AND** the temporary document and reports are not published as OpenSpec artifacts

### Requirement: Implement an OpenSpec change through its tasks

The OpenSpec adapter SHALL implement `openspec/changes/<id>` with a prompt that asks the agent to read the change, follow `openspec instructions apply --change <id>`, complete the tasks in order and tick each one in `tasks.md`, and not archive the change. Only `tasks.md` SHALL be editable inside the change folder.

#### Scenario: Implementation prompt

- **WHEN** the adapter describes the implementation of `add-farewell`
- **THEN** the directory is `openspec/changes/add-farewell`, the editable files are `tasks.md`, and the prompt names the change and tells the agent not to archive it

### Requirement: Revise an OpenSpec change from feedback

The OpenSpec revision prompt SHALL ask the planner to revise `openspec/changes/<id>/` in place, using EGM resolve to assess the feedback, keeping agreed scope unless the user decides otherwise, and validating the change before handing it back. It SHALL NOT ask the planner to implement or archive the change.

#### Scenario: Build failure feedback

- **WHEN** the station revises change `add-farewell` with a failed check
- **THEN** the prompt names `openspec/changes/add-farewell/`, the feedback, the issue and the EGM resolve skill

### Requirement: Decide when to brainstorm and when to draft

The Elephant SHALL decide from the issue and relevant repository evidence. It SHALL brainstorm when an unresolved question would materially change the problem, scope, behavior, acceptance criteria, compatibility, risk or design direction. Otherwise it SHALL draft directly.

#### Scenario: Draft a settled change directly

- **WHEN** the issue and repository evidence establish the desired behavior, scope and observable success with no consequential tradeoff left to settle
- **THEN** the Elephant proceeds to OpenSpec drafting without dispatching brainstorming Goldfish

#### Scenario: Brainstorm a consequential choice

- **WHEN** a material ambiguity or design tradeoff remains after inspecting repository evidence
- **THEN** the Elephant asks decision-changing questions, presents an anchored hypothesis for readiness, and runs upstream Goldfish before drafting

#### Scenario: Brainstorming is sufficient

- **WHEN** the brief states the problem, in-scope and out-of-scope behavior, observable success and agreed direction, and the user has resolved or explicitly accepted material Goldfish objections and aligned on the brief
- **THEN** the Elephant stops brainstorming and drafts the native OpenSpec artifacts
- **AND** remaining reversible implementation details do not trigger another brainstorming round

### Requirement: Archive an OpenSpec change

The OpenSpec adapter SHALL archive `openspec/changes/<id>` with a command that fails when any task is unfinished, then runs `openspec archive <id> --yes`, then validates every spec strictly. It SHALL allow changes only under `openspec/`.

#### Scenario: Unfinished tasks

- **WHEN** `tasks.md` has an unticked task
- **THEN** the command exits non-zero, names how many tasks remain, and archives nothing

#### Scenario: Finished change

- **WHEN** every task is ticked and the deltas apply
- **THEN** the deltas are merged into `openspec/specs/`, the folder moves under `openspec/changes/archive/`, and the command exits 0

### Requirement: Draft a Purpose for new capabilities

The OpenSpec draft and revision prompts SHALL ask that a delta creating a capability start with a `## Purpose` of at least one full sentence, because archiving copies it into the new spec and strict validation rejects a placeholder.

#### Scenario: New capability archived

- **WHEN** a change whose delta creates a capability with a `## Purpose` is archived
- **THEN** the new spec carries that Purpose and passes strict validation

### Requirement: Check an implementation against its OpenSpec change

The OpenSpec adapter SHALL describe conformance for `openspec/changes/<id>/`, asking the reviewer to read the proposal, design, spec deltas and tasks and to report unfinished tasks and unimplemented requirements (completeness), code that contradicts a requirement or scenario (correctness), and departures from the design (coherence), without changing files.

#### Scenario: OpenSpec conformance guidance

- **WHEN** conformance is described for `add-widget`
- **THEN** the folder is `openspec/changes/add-widget` and the prompt names completeness, correctness and coherence

### Requirement: Draft testable scenarios

The OpenSpec draft and revision prompts SHALL ask that every scenario state its trigger and an outcome an automated test can observe through a public interface, such as command output, an exit code, a file, a Git ref or an API response, using concrete values rather than qualities such as "correctly" or "quickly".

#### Scenario: Draft prompt asks for testable scenarios

- **WHEN** the adapter builds the draft prompt for a work item
- **THEN** the prompt asks for scenarios whose THEN step names an observable outcome with concrete values

#### Scenario: Revision prompt asks for testable scenarios

- **WHEN** the adapter builds the revision prompt for a work item and feedback
- **THEN** the prompt asks for scenarios whose THEN step names an observable outcome with concrete values

### Requirement: List the scenarios a change adds or modifies

The OpenSpec adapter's `scenarios(id)` SHALL give a command that prints the change's spec deltas as JSON with `openspec show`, to run in the guest, and a reader that returns, in delta order, every scenario of each ADDED or MODIFIED requirement with its capability, requirement name, scenario name, operation and text. The reader SHALL fail with a spec error when the change is unknown, the command exits other than 0, or the output is unreadable.

#### Scenario: Added and modified requirements

- **WHEN** the change adds one requirement with two scenarios and modifies one with three
- **THEN** the reader returns five scenarios, each with its capability and requirement and the operation `added` or `modified`

#### Scenario: Unknown change

- **WHEN** `openspec show` reports the change unknown
- **THEN** the reader fails with a spec error naming the change

### Requirement: List the scenarios a change removes

The command SHALL also print, for each capability with a delta whose main spec exists, that spec as JSON. The reader SHALL return with the operation `removed`, and the text from the main spec, every main-spec scenario of a REMOVED requirement, of the old name of a RENAMED requirement, and of a MODIFIED requirement whose new text no longer lists it.

#### Scenario: Removed requirement

- **GIVEN** the main spec's requirement `Old thing` has two scenarios
- **WHEN** the change removes `Old thing`
- **THEN** the reader returns both scenarios with the operation `removed`

#### Scenario: Renamed requirement

- **WHEN** the change renames a requirement with one scenario
- **THEN** the reader returns that scenario under the old requirement name with the operation `removed`

#### Scenario: Scenario dropped from a modified requirement

- **GIVEN** the main spec's requirement has scenarios `A` and `B`
- **WHEN** the change modifies it and keeps only `A`
- **THEN** the reader returns `A` as `modified` and `B` as `removed`

### Requirement: Leave acceptance tests to verify

The draft and revise prompts SHALL tell the agent not to add tasks that write, update or delete acceptance tests for the change's scenarios, because verify writes tests for ADDED and MODIFIED scenarios and retires earlier tests of modified and removed ones.

#### Scenario: Prompt leaves acceptance tests to verify

- **WHEN** the adapter builds a draft or revise prompt
- **THEN** the prompt says that verify writes and retires acceptance tests and that tasks do not
