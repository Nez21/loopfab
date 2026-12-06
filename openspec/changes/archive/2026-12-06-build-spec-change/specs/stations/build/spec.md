# Spec Delta

## ADDED Requirements

### Requirement: Keep a fixed folder unchanged

When the build input names a fixed directory, the build SHALL treat every path inside it, apart from the listed editable file names directly in it, as a protected check input: a candidate that adds, changes or deletes such a path SHALL end as `gate-changed` naming the path.

#### Scenario: The candidate edits the spec

- **GIVEN** the fixed directory `openspec/changes/add-farewell` with editable `tasks.md`
- **WHEN** the candidate changes `openspec/changes/add-farewell/proposal.md`
- **THEN** the outcome is `gate-changed` for that path

#### Scenario: The candidate ticks tasks

- **GIVEN** the same fixed directory
- **WHEN** the candidate changes only `openspec/changes/add-farewell/tasks.md` and source files
- **THEN** the build checks the candidate as usual

#### Scenario: The candidate adds a file to the spec

- **GIVEN** the same fixed directory
- **WHEN** the candidate adds `openspec/changes/add-farewell/specs/extra/spec.md`
- **THEN** the outcome is `gate-changed` for that path
