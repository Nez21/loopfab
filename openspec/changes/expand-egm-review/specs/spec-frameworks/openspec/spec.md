## MODIFIED Requirements

### Requirement: Draft one OpenSpec change

The OpenSpec adapter SHALL apply the brainstorming decision rule before drafting `openspec/changes/<id>/`. When brainstorming is needed, it SHALL route clarification, readiness and alignment through the Loopfab interview and carry the agreed brief into upstream EGM drafting and native OpenSpec proposal creation. It SHALL publish only native artifacts and SHALL NOT implement the change.

#### Scenario: Draft prompt

- **WHEN** the adapter drafts work item `fix-widget`
- **THEN** the folder is `openspec/changes/fix-widget` and the prompt names the change, installed skills and issue body

#### Scenario: Planning decisions live in OpenSpec

- **WHEN** the user aligns on the EGM brief and proceeds to drafting
- **THEN** settled decisions go into the applicable native artifacts and the intermediate brief is not published

### Requirement: Supply OpenSpec in the agent image

The image SHALL include the pinned OpenSpec CLI with telemetry and update checks disabled, its generated proposal skill, and the pinned upstream EGM skills and resources used by the workflow.

#### Scenario: Offline check

- **WHEN** a VM with no network runs the adapter's check on a valid change
- **THEN** the check finishes without network and reports no problems

#### Scenario: Offline skill access

- **WHEN** an Elephant or Goldfish session boots the image
- **THEN** it can read the upstream resources without installing a plugin or fetching instructions

### Requirement: Require Goldfish review for EGM drafts

When brainstorming is needed, the adapter SHALL use the fresh-context Goldfish review prescribed by `egm-brainstorm` on the confirmed working hypothesis. Only an explicit final review request SHALL invoke `egm-review` in uninterrupted mode after validation. It SHALL cover all five upstream stages. The upstream skills SHALL define the reviewer roles and instructions.

#### Scenario: Structural validation succeeds

- **WHEN** a draft passes OpenSpec validation
- **THEN** the station runs independent final review only if it was requested

#### Scenario: Confirm the working hypothesis

- **WHEN** the user confirms readiness
- **THEN** the Elephant runs the upstream brainstorming Goldfish in parallel, synthesizes a brief and asks the user to align before drafting

#### Scenario: Request final review

- **WHEN** a validated draft has final review selected
- **THEN** the wrapper supplies a temporary review document with a clear implementation-plan boundary and invokes the upstream five-stage workflow
- **AND** the temporary document and reports are not published as OpenSpec artifacts

## ADDED Requirements

### Requirement: Decide when to brainstorm and when to draft

The Elephant SHALL decide from the issue and relevant repository evidence. It SHALL brainstorm when an unresolved question would materially change the problem, scope, behavior, acceptance criteria, compatibility, risk or design direction. Otherwise it SHALL draft directly.

#### Scenario: Draft a settled change directly

- **WHEN** the issue and repository evidence establish the desired behavior, scope and observable success with no consequential tradeoff left to settle
- **THEN** the Elephant proceeds to OpenSpec drafting without dispatching brainstorming Goldfish

#### Scenario: Brainstorm a consequential choice

- **WHEN** a material ambiguity or design tradeoff remains after inspecting repository evidence
- **THEN** the Elephant asks decision-changing questions, presents an anchored hypothesis for readiness, and runs upstream Goldfish before drafting

#### Scenario: Brainstorming is sufficient

- **WHEN** the brief states the problem, in-scope and out-of-scope behavior, observable success and agreed direction, and the user has resolved or explicitly accepted material Goldfish objections and aligned on the brief
- **THEN** the Elephant stops brainstorming and drafts the native OpenSpec artifacts
- **AND** remaining reversible implementation details do not trigger another brainstorming round
