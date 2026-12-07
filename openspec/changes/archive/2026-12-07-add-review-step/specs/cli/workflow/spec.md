# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: Built-in workflows archive

The built-in `feature` and `fix` workflows SHALL review a published build, revise the build from the findings with a feedback build step and review again, and archive once the review is `clean` or `incomplete`. `feature` SHALL end `done` when archived; `fix` SHALL end `done` when archived or skipped.

#### Scenario: Feature archives

- **WHEN** the build step of `feature` publishes, the review is clean, and the archive succeeds
- **THEN** `loopfab/build/<id>` points at the archive commit, the workflow ends `done`, and the command exits 0

#### Scenario: Fix without a change folder

- **WHEN** `fix` builds an issue, the review is clean, and the build commit has no change folder
- **THEN** the archive step ends `skipped` and the workflow ends `done`

#### Scenario: Review finds a problem

- **WHEN** the review of `fix` ends `findings`
- **THEN** a feedback build step revises the build and the review runs again on the new commit
