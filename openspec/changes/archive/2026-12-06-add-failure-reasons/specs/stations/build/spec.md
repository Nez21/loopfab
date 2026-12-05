# Spec Delta

## ADDED Requirements

### Requirement: Report failures with diagnostics

An `agent-error` outcome SHALL carry the agent failure reason and exit code. A station failure SHALL identify its phase and operation and SHALL carry the exit code and a bounded, sanitized detail when the underlying Git, file-system or sandbox step provides them. Detail SHALL NOT contain control characters other than newline and tab, and SHALL NOT expose agent prompts, transcripts, or credentials.

#### Scenario: The agent turn fails

- **WHEN** the turn fails as `agent-error`
- **THEN** the outcome reports the failure reason and any exit code without starting a check

#### Scenario: A host Git step fails

- **WHEN** a host Git command exits nonzero
- **THEN** the failure carries its exit code and the end of its error output with control characters replaced
