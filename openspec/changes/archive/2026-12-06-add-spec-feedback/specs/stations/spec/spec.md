# Spec Delta

## MODIFIED Requirements

### Requirement: Publish the spec draft

A draft without structural problems that has passed any required review SHALL be published as one host-authored commit on `loopfab/spec/<id>`, whose parent is the base. An existing branch SHALL end the run as `branch-conflict`, except for a revision, which SHALL move the branch from the base to the new commit and SHALL end as `branch-conflict` when the branch no longer points at the base. Publishing a draft SHALL NOT approve it for execution or archive it.

#### Scenario: Published

- **WHEN** the draft passes its structural check and any required review
- **THEN** `loopfab/spec/<id>` points at a commit whose only change from the base is the draft directory

#### Scenario: Publication is not approval

- **WHEN** the station publishes a reviewed draft
- **THEN** it reports the revision for human approval and does not start implementation or archive the change

#### Scenario: Revision published

- **WHEN** a revision based on the tip of `loopfab/spec/<id>` passes its check and review
- **THEN** the branch moves to a commit whose parent is that tip

#### Scenario: Branch moved during a revision

- **WHEN** `loopfab/spec/<id>` no longer points at the revision's base
- **THEN** the run ends as `branch-conflict` and the branch is unchanged

## ADDED Requirements

### Requirement: Revise a spec from feedback

The station SHALL accept optional feedback text of at most 64 KiB. With feedback, the base SHALL already contain the draft directory, and the first turn SHALL use the framework's revision prompt instead of its draft prompt. Interview, check, review and repair SHALL work as for a draft. A recorded run SHALL resume only with the same feedback, or none if it started without.

#### Scenario: Base without the draft

- **WHEN** feedback is given and the base has no draft directory
- **THEN** the run fails as an input failure before any VM starts

#### Scenario: Agent finds nothing to change

- **WHEN** the revision turn leaves the draft directory as it is in the base
- **THEN** the run ends as `no-changes`

#### Scenario: Different feedback on resume

- **WHEN** a paused revision is continued with other feedback
- **THEN** the run fails as an input failure and its record is unchanged
