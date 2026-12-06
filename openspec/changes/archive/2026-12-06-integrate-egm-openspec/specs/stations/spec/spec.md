# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: Check and repair the draft

The station SHALL run `Spec.check` in a fresh offline VM on the checked tree and read the problems with `Spec.problems`. While problems remain and repairs are left, it SHALL send `Spec.repairPrompt` to the same session and check again.

#### Scenario: Repaired draft

- **WHEN** the first check lists problems and the repaired draft has none
- **THEN** both checks are recorded with their problems and the draft advances to required review, or to publication if no review is required

#### Scenario: Repairs exhausted

- **WHEN** problems remain after the last repair
- **THEN** the outcome is `check-failed` with the problems

### Requirement: Publish the spec draft

A draft without structural problems that has passed any required review SHALL be published as one host-authored commit on `loopfab/spec/<id>`, whose parent is the base. An existing branch SHALL end the run as `branch-conflict`. Publishing a draft SHALL NOT approve it for execution or archive it.

#### Scenario: Published

- **WHEN** the draft passes its structural check and any required review
- **THEN** `loopfab/spec/<id>` points at a commit whose only change from the base is the draft directory

#### Scenario: Publication is not approval

- **WHEN** the station publishes a reviewed draft
- **THEN** it reports the revision for human approval and does not start implementation or archive the change
