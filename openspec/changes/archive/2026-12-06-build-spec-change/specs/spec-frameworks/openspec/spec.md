# Spec Delta

## ADDED Requirements

### Requirement: Implement an OpenSpec change through its tasks

The OpenSpec adapter SHALL implement `openspec/changes/<id>` with a prompt that asks the agent to read the change, follow `openspec instructions apply --change <id>`, complete the tasks in order and tick each one in `tasks.md`, and not archive the change. Only `tasks.md` SHALL be editable inside the change folder.

#### Scenario: Implementation prompt

- **WHEN** the adapter describes the implementation of `add-farewell`
- **THEN** the directory is `openspec/changes/add-farewell`, the editable files are `tasks.md`, and the prompt names the change and tells the agent not to archive it
