# Spec Delta

## ADDED Requirements

### Requirement: Replace an earlier build

When the input names the commit it replaces, a passing build SHALL move `loopfab/build/<id>` from that commit to the new commit with a compare-and-swap update, keeping the fixed base as the new commit's only parent. A branch that no longer points at the named commit, or no longer exists, SHALL end as `branch-conflict` and stay unchanged.

#### Scenario: Earlier build replaced

- **GIVEN** `loopfab/build/<id>` points at an earlier build that is not the base
- **WHEN** a build that names that commit passes its check
- **THEN** the branch points at a new commit whose parent is the base

#### Scenario: Branch moved meanwhile

- **GIVEN** `loopfab/build/<id>` was moved after the build started
- **WHEN** the build passes its check
- **THEN** the outcome is `branch-conflict` and the branch is unchanged

## MODIFIED Requirements

### Requirement: Publish one local host-authored commit

Only after the check exits zero SHALL the station create `loopfab/build/<id>` at one host-authored commit using the checked tree and the fixed base as its only parent. Branch creation SHALL be atomic and SHALL NOT overwrite an existing branch, except for a revision or a build that names the commit it replaces. The station SHALL NOT modify the host checkout, index, or other branches, or push refs.

#### Scenario: The check passes and the target branch is absent

- **WHEN** the station publishes the checked candidate
- **THEN** `loopfab/build/<id>` points to a host-authored child of the base and the outcome identifies the branch and commit

#### Scenario: A concurrent writer creates the target branch

- **WHEN** the target branch already exists at the time of publication
- **THEN** the station reports a branch conflict and leaves that branch unchanged
