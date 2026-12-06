## ADDED Requirements

### Requirement: Describe the planning workflow for a draft

A spec framework MAY describe a planning workflow and an optional final review alongside the draft prompt. It SHALL describe the handoffs and completion evidence without executing the workflow or touching files. A workflow requiring fresh agents SHALL NOT substitute same-session critique.

#### Scenario: No review workflow

- **WHEN** a framework that does not support final review receives a request for it
- **THEN** the request fails before an agent turn rather than silently skipping review

## MODIFIED Requirements

### Requirement: Describe a revision of a draft

A spec framework SHALL describe a revision from feedback: the same draft directory, a prompt carrying the issue and feedback, and its applicable planning instructions. It SHALL support the same optional final review as a new draft.

#### Scenario: Revision of a draft

- **WHEN** the station asks for a revision with feedback
- **THEN** the framework returns the draft directory, the issue and feedback, and the revision workflow instructions
