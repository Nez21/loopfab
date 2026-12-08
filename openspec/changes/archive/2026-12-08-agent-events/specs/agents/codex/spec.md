# Codex agent transcript

## MODIFIED Requirements

### Requirement: Report successful turn completion

A turn SHALL succeed only after a valid Codex completion event and a successful process exit, with no conflicting terminal failure. The adapter SHALL frame stdout JSONL independently of stderr and SHALL NOT treat model messages, tool output, or stderr as terminal evidence.

#### Scenario: Completion split across chunks

- **WHEN** a valid completion record is split across stdout chunks with stderr interleaved, followed by exit zero
- **THEN** the turn succeeds without exposing the raw completion record or stderr

#### Scenario: Exit zero without completion

- **WHEN** the process exits zero without a valid completion record
- **THEN** the turn fails as `agent-error`

#### Scenario: Completion followed by nonzero exit

- **WHEN** the process reports completion but then exits nonzero
- **THEN** the turn fails as `agent-error`

## ADDED Requirements

### Requirement: Deliver supported transcript items during a turn

When the caller enables transcript delivery, the adapter SHALL forward recognized agent messages, command starts and command results from framed Codex stdout as provider-neutral items during the turn. The adapter SHALL omit raw provider envelopes, stderr, reasoning, and unrecognized item types from the transcript.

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
