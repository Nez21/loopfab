# Spec Delta

## ADDED Requirements

### Requirement: Describe how to archive a change

The spec port SHALL describe how to archive the change of a work item: the change folder, a shell command that archives it inside the workspace with no network, and the path prefixes the command may change.

#### Scenario: Archive described

- **WHEN** the archive station asks how to archive work item `<id>`
- **THEN** the port returns the folder, the command and the allowed path prefixes, and runs nothing itself
