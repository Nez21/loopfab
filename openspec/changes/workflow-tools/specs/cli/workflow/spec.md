# Workflow Specification Delta

## ADDED Requirements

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
