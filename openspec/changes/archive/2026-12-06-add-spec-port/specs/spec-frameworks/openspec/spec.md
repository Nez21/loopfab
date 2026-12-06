# Spec Delta

## ADDED Requirements

### Requirement: Draft one OpenSpec change

The OpenSpec adapter SHALL place the draft of work item `<id>` in `openspec/changes/<id>/`. Its prompt SHALL ask the agent to create the change with the OpenSpec CLI, write each artifact following `openspec instructions`, check its work with `openspec validate` and `openspec status`, write nothing outside the change folder, and not implement the change.

#### Scenario: Draft prompt

- **WHEN** the adapter drafts work item `fix-widget`
- **THEN** the folder is `openspec/changes/fix-widget` and the prompt names the change `fix-widget`, the OpenSpec commands, and the issue body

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

The Codex base image SHALL include a pinned OpenSpec CLI with telemetry and update checks turned off, so the agent and an offline check VM booted from the same image can run it.

#### Scenario: Offline check

- **WHEN** a VM with no network boots the base image and runs the adapter's check on a valid change
- **THEN** the check finishes without network access and the adapter returns no problems
