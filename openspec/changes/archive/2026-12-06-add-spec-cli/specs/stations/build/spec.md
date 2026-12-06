# Spec Delta

## MODIFIED Requirements

### Requirement: Publish one local host-authored commit

Only after the check exits zero SHALL the station create `loopfab/build/<id>` at one host-authored commit using the checked tree and the fixed base as its only parent. Branch creation SHALL be atomic and SHALL NOT overwrite an existing branch. The station SHALL NOT modify the host checkout, index, or other branches, or push refs.

#### Scenario: The check passes and the target branch is absent

- **WHEN** the station publishes the checked candidate
- **THEN** `loopfab/build/<id>` points to a host-authored child of the base and the outcome identifies the branch and commit

#### Scenario: A concurrent writer creates the target branch

- **WHEN** the target branch already exists at the time of publication
- **THEN** the station reports a branch conflict and leaves that branch unchanged
