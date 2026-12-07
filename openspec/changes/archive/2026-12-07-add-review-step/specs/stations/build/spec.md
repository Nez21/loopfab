# Spec Delta

## ADDED Requirements

### Requirement: Revise a published build

When the input marks the build as a revision, its base SHALL be the current commit of `loopfab/build/<id>`, and a passing build SHALL move that branch from the base to the new commit with a compare-and-swap update instead of creating it. A branch that no longer points at the base SHALL end as `branch-conflict`.

#### Scenario: Revision published

- **GIVEN** `loopfab/build/<id>` points at the base
- **WHEN** a revision build passes its check
- **THEN** the branch points at a new commit whose parent is the base

#### Scenario: Branch moved during the revision

- **GIVEN** `loopfab/build/<id>` was moved after the revision started
- **WHEN** the revision passes its check
- **THEN** the outcome is `branch-conflict` and the branch is unchanged
