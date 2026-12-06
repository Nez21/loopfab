# Spec Delta

## ADDED Requirements

### Requirement: Resume the recorded Codex session

The adapter SHALL record the UUID thread id that Codex reports for a binding's first turn, including a failed turn, and run each later turn with `codex exec resume` for that thread. It SHALL treat an invalid thread id, or a later turn reporting another thread, as `agent-error` with reason `protocol`.

#### Scenario: Second turn resumes the first

- **GIVEN** a first turn that reported thread `T`
- **WHEN** the caller runs another turn on the same binding
- **THEN** Codex runs `exec resume` for `T` with the same provider settings and the prompt as input

#### Scenario: Resumed turn reports another thread

- **WHEN** a resumed turn reports a thread other than `T`
- **THEN** the turn fails as `agent-error` with reason `protocol`
