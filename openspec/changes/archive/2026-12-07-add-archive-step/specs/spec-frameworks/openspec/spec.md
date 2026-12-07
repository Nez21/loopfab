# Spec Delta

## ADDED Requirements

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
