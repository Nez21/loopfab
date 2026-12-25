## ADDED Requirements

### Requirement: Review before verify in feature

The built-in `feature` SHALL review each published build before it verifies it. Review `clean` and `incomplete` SHALL go to verify, and `findings` to a `fix` feedback build step that returns to the review. Verify `passed`, `skipped` and `inconclusive` SHALL go to archive; `failed` SHALL go to a `repair` feedback build step with `maxRuns: 2` that returns to the review. `feature` SHALL allow 12 stage runs.

#### Scenario: Clean review goes to verify

- **WHEN** the review step of `feature` ends `clean`
- **THEN** the verify step runs on the reviewed build commit

#### Scenario: Review findings in feature

- **WHEN** the review step of `feature` ends `findings`
- **THEN** the `fix` step builds with the findings as feedback and the review runs again on the new commit, with no verify step in between

#### Scenario: Acceptance fails in feature

- **WHEN** the verify step of `feature` ends `failed`
- **THEN** the `repair` step builds with the failed scenarios as feedback, and the review runs on the new commit before verify runs again

#### Scenario: Feature step budget

- **WHEN** a `feature` run without a `feature` workflow in the config has used 12 stage runs and another step is due
- **THEN** the workflow ends `budget-exhausted` and exits 4

## MODIFIED Requirements

### Requirement: Built-in workflows archive

The built-in `feature` and `fix` workflows SHALL review a published build, revise the build from the findings with a feedback build step and review again. `fix` SHALL archive once the review is `clean` or `incomplete`; `feature` SHALL verify such a build first and archive once verify ends `passed`, `skipped` or `inconclusive`. `feature` SHALL end `done` when archived; `fix` SHALL end `done` when archived or skipped.

#### Scenario: Feature archives

- **WHEN** the build step of `feature` publishes, the review is clean, verify passes, and the archive succeeds
- **THEN** `loopfab/build/<id>` points at the archive commit, the workflow ends `done`, and the command exits 0

#### Scenario: Fix without a change folder

- **WHEN** `fix` builds an issue, the review is clean, and the build commit has no change folder
- **THEN** the archive step ends `skipped` and the workflow ends `done`

#### Scenario: Review finds a problem

- **WHEN** the review of `fix` ends `findings`
- **THEN** a feedback build step revises the build and the review runs again on the new commit

### Requirement: Pass build disputes to verify

A build step record SHALL keep the disputes text of its published outcome. A verify step SHALL receive the disputes text of the latest build step since the previous verify step that kept one, if any.

#### Scenario: Repair disputes a scenario

- **WHEN** a repair build publishes with a disputes file, the review ends `clean`, and the verify step runs
- **THEN** the verify step receives that file's text

#### Scenario: Fix after a disputing repair

- **GIVEN** a repair build that published with a disputes file
- **WHEN** the review ends `findings`, a fix build publishes without a disputes file, and the verify step runs
- **THEN** the verify step receives the repair build's disputes text

#### Scenario: Disputes already ruled

- **GIVEN** a build that published with a disputes file and a verify step after it
- **WHEN** a later build publishes without a disputes file and the verify step runs again
- **THEN** the verify step receives no disputes

## REMOVED Requirements

### Requirement: Verify before review in feature

**Reason**: `feature` now reviews each build before it verifies it; see "Review before verify in feature".
**Migration**: To keep the old order, define a `feature` workflow in `.loopfab/config.yaml` with the old routes: build `published` to verify, verify `passed`, `skipped` and `inconclusive` to review, `repair` and `fix` back to verify, review `clean` and `incomplete` to archive.
