# Spec Delta

## ADDED Requirements

### Requirement: Archive the built change

A workflow step `{ tool: archive }` SHALL run the archive station on the latest published build commit of the workflow and route its outcome: `archived`, `skipped`, `archive-failed`, `invalid-candidate` or `branch-conflict`. With no published build the workflow SHALL stop with a note. Tool steps SHALL NOT count against `maxSteps`.

#### Scenario: Nothing built

- **WHEN** an archive step is due and no build step published
- **THEN** the workflow stops with a note naming the step

### Requirement: Built-in workflows archive

The built-in `feature` workflow SHALL archive after a published build and end `done` when archived. The built-in `fix` workflow SHALL archive after a published build and end `done` when archived or skipped.

#### Scenario: Feature archives

- **WHEN** the build step of `feature` publishes and the archive succeeds
- **THEN** `loopfab/build/<id>` points at the archive commit, the workflow ends `done`, and the command exits 0

#### Scenario: Fix without a change folder

- **WHEN** `fix` builds an issue and the build commit has no change folder
- **THEN** the archive step ends `skipped` and the workflow ends `done`
