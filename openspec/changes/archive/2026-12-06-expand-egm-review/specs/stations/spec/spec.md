## MODIFIED Requirements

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

## ADDED Requirements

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
