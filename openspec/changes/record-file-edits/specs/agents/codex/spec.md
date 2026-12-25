## MODIFIED Requirements

### Requirement: Deliver supported transcript items during a turn

When the caller enables transcript delivery, the adapter SHALL forward recognized agent messages, command starts, command results and finished file edits from framed Codex stdout as provider-neutral items during the turn. The adapter SHALL omit raw provider envelopes, stderr, reasoning, and unrecognized item types from the transcript.

#### Scenario: Command result arrives before process exit

- **WHEN** Codex emits a supported command start and result while the process remains running
- **THEN** the caller receives both items before the process exits, with a shared item identity
- **AND** the command result carries the available output and exit status

#### Scenario: The transcript sink is slow

- **WHEN** the caller's transcript sink takes time to accept items while Codex runs
- **THEN** the adapter delivers every supported item in order, waiting for the sink to accept each item before reading the next
- **AND** the turn's execution deadline keeps its existing meaning: when it passes, the turn fails as `timeout` and the guest process is stopped

#### Scenario: Caller does not enable transcript delivery

- **WHEN** the caller runs a turn without requesting transcript delivery
- **THEN** the adapter returns the established turn outcome without emitting transcript items

#### Scenario: Codex edits files

- **WHEN** Codex finishes an edit that adds one file and updates another
- **THEN** the caller receives one item with both paths, the kind of each change and the outcome `applied`

#### Scenario: An edit cannot be applied

- **WHEN** Codex reports a file edit as failed
- **THEN** the caller receives the item with the outcome `failed`
