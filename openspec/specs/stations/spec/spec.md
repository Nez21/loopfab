# stations/spec Specification

## Purpose

Draft a spec for one work item in an agent session, interview the user through questions when the agent needs them, check and repair the draft in a fresh VM, and publish only the draft directory as one local commit.

## Requirements

### Requirement: Draft a spec for one work item

The spec station SHALL run the agent in a VM on a clone of the base, with the prompt from `Spec.draft` and the questions protocol, and capture the workspace as a candidate after the turn. Only the draft directory named by `Spec.draft` SHALL be taken from the candidate.

#### Scenario: The agent writes a draft

- **WHEN** the agent writes files in the draft directory and elsewhere
- **THEN** the checked tree is the base tree with only the draft directory replaced

#### Scenario: Nothing drafted

- **WHEN** the turn leaves the draft directory as it is in the base
- **THEN** the outcome is `no-changes`

#### Scenario: Not a regular file

- **WHEN** the draft directory holds a symlink or a submodule
- **THEN** the outcome is `invalid-candidate`

### Requirement: Check and repair the draft

The station SHALL run `Spec.check` in a fresh offline VM on the checked tree and read the problems with `Spec.problems`. While problems remain and repairs are left, it SHALL send `Spec.repairPrompt` to the same session and check again.

#### Scenario: Repaired draft

- **WHEN** the first check lists problems and the repaired draft has none
- **THEN** both checks are recorded with their problems and the draft advances to required review, or to publication if no review is required

#### Scenario: Repairs exhausted

- **WHEN** problems remain after the last repair
- **THEN** the outcome is `check-failed` with the problems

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

### Requirement: Record and resume spec runs

The station SHALL record its progress through the `RunState` port like the build station, including the problems of each check, and the interview in `interview.json`, and SHALL continue a paused or running record from its checkpoint and session. A finished run, a different base or a changed work item SHALL fail in phase `input`.

#### Scenario: Paused on quota

- **WHEN** a turn ends with quota
- **THEN** the run is saved `paused` and a later call resumes it

### Requirement: Interview the user before drafting

The spec station SHALL interview the user through the shared agent interview, with at most `maxQuestionRounds` rounds, telling the agent to ask before it drafts when the issue leaves scope, behaviour or naming open, and to record each assumption in the spec when no rounds remain. Questions SHALL pause the run, keeping the workspace and agent session, with outcome `questions`.

#### Scenario: The agent asks

- **WHEN** a turn ends with a valid questions file
- **THEN** the run is saved `paused` with the questions and the outcome is `questions`

#### Scenario: The user answers

- **WHEN** the station is called with answers while questions are pending
- **THEN** it restores the workspace and session, sends the answers, and records the round

### Requirement: Review the validated draft independently

When the selected adapter requires EGM review, the station SHALL use fresh, read-only reviewer sessions on the same structurally valid candidate. Reviewers SHALL receive the relevant work item, draft, current specs, and source, but not the planning conversation or each other's findings. The station SHALL record the result of each requested review against the candidate it examined.

#### Scenario: Two independent review lenses

- **WHEN** an EGM draft passes structural validation
- **THEN** one fresh reviewer evaluates behavior and missing scenarios, and another evaluates codebase fit and task readiness against the same candidate

#### Scenario: Re-review a repaired draft

- **WHEN** the Elephant changes the draft to address review findings
- **THEN** the station validates the revised candidate again and starts fresh reviewer sessions for it

#### Scenario: A reviewer does not return a usable report

- **WHEN** a required reviewer ends its turn without a usable findings report
- **THEN** the station records the review as incomplete and does not publish the candidate as reviewed

#### Scenario: A reviewer turn fails

- **WHEN** a reviewer's agent turn fails with an agent error
- **THEN** the run finishes with that agent error, as a failed planner turn does, and the candidate is not published

#### Scenario: A reviewer hits quota

- **WHEN** a reviewer's agent turn reports exhausted quota
- **THEN** the station keeps the reviewed revision, records the reviews that completed, and pauses the run with outcome `quota`
- **AND** rerunning reviews the same revision without another planner turn, starting with the reviewers that had not completed

#### Scenario: A reviewer VM cannot start

- **WHEN** the sandbox fails to create or stop a reviewer VM, or fails to read its report
- **THEN** the run fails with a stage failure and keeps its last saved state so it can be rerun

### Requirement: Resolve review findings before publication

The station SHALL route actionable blocker and major findings to the Elephant for bounded resolution. Nits SHALL NOT block publication. A resolution that changes agreed scope SHALL require a user decision; the planner SHALL NOT silently expand or narrow that scope.

#### Scenario: Findings cleared after a repair

- **WHEN** the reviewed revision has no unresolved blocker or major findings and all required reviews completed
- **THEN** it is eligible for publication as a reviewed draft

#### Scenario: A fix would change agreed scope

- **WHEN** resolving a finding requires the user to choose a different scope
- **THEN** the station uses the planning interview to request that decision and does not publish until it is resolved

#### Scenario: Reviews remain unresolved at the repair limit

- **WHEN** the repair budget is exhausted and a blocker or major finding remains unresolved
- **THEN** the station returns the unresolved findings and does not publish the draft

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
