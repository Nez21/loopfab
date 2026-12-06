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

The station SHALL run independent post-draft review only when requested. The review SHALL run on the same structurally valid candidate in fresh read-only reviewer contexts, with only the inputs each upstream stage permits. The station SHALL record results against the candidate and assignment and SHALL NOT count a missing or unusable report as completed.

#### Scenario: No final review requested

- **WHEN** the draft passes validation after required planning
- **THEN** the station can publish without dispatching a post-draft reviewer

#### Scenario: Two independent review lenses

- **WHEN** the station runs the requested final review
- **THEN** upstream EGM evaluates feature design and implementation readiness against the same candidate through its five stages rather than a separate default pair

#### Scenario: A reviewer does not return a usable report

- **WHEN** a required reviewer does not produce usable evidence
- **THEN** the station does not publish the candidate as reviewed

#### Scenario: A reviewer turn fails

- **WHEN** a required final reviewer fails its turn and the upstream workflow cannot complete that assignment
- **THEN** the failure is recorded and the candidate is not published

#### Scenario: A reviewer hits quota

- **WHEN** quota interrupts a requested final review
- **THEN** the station saves the candidate and verified progress and continues unfinished review on the same candidate without another planner turn

#### Scenario: A reviewer VM cannot start

- **WHEN** sandbox infrastructure prevents final review from starting or continuing
- **THEN** the station reports a stage failure and retains the last saved state so the user can retry

#### Scenario: Re-review a repaired draft

- **WHEN** the Elephant changes the draft to address final-review findings
- **THEN** the station validates the revised candidate and repeats the requested review, without reusing reports from the prior candidate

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

### Requirement: Explain why a final review failed

A `review-failed` outcome SHALL name its reason: `repairs-exhausted`, `unanswerable-questions`, `invalid-dispatch`, `missing-prompt`, `missing-prior-report` or `incomplete-report`. The run record SHALL keep the reason and the reports of the current candidate, so the blocking findings stay readable after the run ends.

#### Scenario: Findings left after the last repair

- **WHEN** blocking findings remain on the candidate and no repairs are left
- **THEN** the outcome is `review-failed` with reason `repairs-exhausted` and the recorded reviews hold those findings

### Requirement: Complete upstream brainstorming before drafting

When the adapter requires brainstorming, the station SHALL require explicit user readiness before Goldfish dispatch and explicit user alignment on the synthesized brief before drafting. It SHALL preserve the brief and planning progress through the shared interview and SHALL require evidence that the skill's fresh reviewers completed. It SHALL stop with an actionable outcome if fresh collaboration is unavailable or incomplete rather than substituting a self-review or accepting a draft.

#### Scenario: Waiting for readiness or alignment

- **WHEN** the Elephant requests either decision
- **THEN** the station exposes the hypothesis or brief and pauses for an explicit answer that can be supplied on resume

#### Scenario: Fresh-agent dispatch is unavailable

- **WHEN** the runtime cannot demonstrate independent reviewer execution
- **THEN** the station does not accept the brainstorm as complete or publish a draft

### Requirement: Protect final review context and publication

The station SHALL require completion of the upstream five-stage final review when selected and SHALL use the existing bounded planner repair and scope interview for actionable findings. The review orchestration SHALL NOT change the candidate or publish it. A missing stage or unresolved blocker or major SHALL prevent publication; a nit SHALL NOT. Structural validation and any requested final review SHALL apply to the exact tree published.

#### Scenario: Isolate Comprehension

- **WHEN** final review reaches Comprehension
- **THEN** the reviewer cannot read repository source, Git history, the work item, planner files or peer reports

#### Scenario: Candidate passes

- **WHEN** planning, validation and any requested final review complete without publication blockers
- **THEN** the station publishes only the native OpenSpec draft, without approving implementation or archiving it

### Requirement: Identify the planning workflow on resume

The station SHALL record the workflow, final-review selection and verified progress. It SHALL reject continuation of a run whose record predates the upstream workflow rather than silently skipping required brainstorming. Historical records SHALL remain inspectable.

#### Scenario: A paused run predates upstream brainstorming

- **WHEN** the user tries to continue it
- **THEN** the station fails before starting a VM or mutating the record, and explains how to start a new run
