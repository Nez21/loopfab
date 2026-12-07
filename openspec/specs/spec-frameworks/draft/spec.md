# spec-frameworks/draft Specification

## Purpose

Let a spec framework describe how an agent drafts a spec for a work item and how a guest check decides whether that draft is complete, without the spec stage knowing the framework.

## Requirements

### Requirement: Describe a work item's spec draft

The `Spec` service SHALL give, for a work item, the repository-relative folder that holds its draft and the prompt that asks an agent to write the draft there from the work item's body. It SHALL NOT run commands or touch files.

#### Scenario: Draft a work item

- **WHEN** the caller asks for the draft of work item `fix-widget`
- **THEN** it receives a normalized relative folder and a prompt that contains the work item's body and names that folder

### Requirement: Check a draft through command output

The `Spec` service SHALL give a shell command that checks the draft when run in a workspace holding the base commit plus the draft folder, and SHALL read that command's exit code, stdout and stderr into a list of problems. An empty list means the draft passed. Output the service cannot read SHALL fail with `SpecError` instead of producing problems.

#### Scenario: A valid draft

- **WHEN** the check output reports the draft valid and complete
- **THEN** the service returns no problems

#### Scenario: An invalid draft

- **WHEN** the check output reports issues with the draft
- **THEN** the service returns one problem per issue, with the file path when the framework names one

#### Scenario: A broken check

- **WHEN** the check output is empty or not in the expected form
- **THEN** the service fails with `SpecError`

### Requirement: Ask for a repair of the problems

The `Spec` service SHALL turn a non-empty list of problems into a repair prompt for the same agent session. The prompt SHALL be bounded in size whatever the number or length of the problems.

#### Scenario: Many problems

- **WHEN** the caller asks for a repair prompt for more problems than the bound allows
- **THEN** the prompt lists the first problems up to the bound and says how many were left out

### Requirement: Describe how to implement a change

The spec port SHALL describe how to implement the change for a work item ID: the repository-relative directory that holds it, the agent's prompt, and the file names inside that directory the agent may edit while implementing it.

#### Scenario: Implementation of a drafted change

- **GIVEN** a change drafted for work item `add-farewell`
- **WHEN** the station asks the port how to implement `add-farewell`
- **THEN** the directory is the one the draft was written to

### Requirement: Describe a revision of a draft

A spec framework SHALL describe a revision from feedback: the same draft directory, a prompt carrying the issue and feedback, and its applicable planning instructions. It SHALL support the same optional final review as a new draft.

#### Scenario: Revision of a draft

- **WHEN** the station asks for a revision with feedback
- **THEN** the framework returns the draft directory, the issue and feedback, and the revision workflow instructions

### Requirement: Describe the planning workflow for a draft

A spec framework MAY describe a planning workflow and an optional final review alongside the draft prompt. It SHALL describe the handoffs and completion evidence without executing the workflow or touching files. A workflow requiring fresh agents SHALL NOT substitute same-session critique.

#### Scenario: No review workflow

- **WHEN** a framework that does not support final review receives a request for it
- **THEN** the request fails before an agent turn rather than silently skipping review

### Requirement: Describe how to archive a change

The spec port SHALL describe how to archive the change of a work item: the change folder, a shell command that archives it inside the workspace with no network, and the path prefixes the command may change.

#### Scenario: Archive described

- **WHEN** the archive station asks how to archive work item `<id>`
- **THEN** the port returns the folder, the command and the allowed path prefixes, and runs nothing itself

### Requirement: Describe how to check an implementation against a change

The spec port SHALL describe, for a work item id, the folder of its change and the guidance for checking an implementation against it, without running anything.

#### Scenario: Conformance description

- **WHEN** the review asks the spec port how to check work item `add-widget`
- **THEN** it gets the change folder of `add-widget` and a prompt describing what to compare
