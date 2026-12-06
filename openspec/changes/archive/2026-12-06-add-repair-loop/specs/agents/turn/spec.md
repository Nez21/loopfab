# Spec Delta

## MODIFIED Requirements

### Requirement: Run one agent turn

The service SHALL accept a prompt and complete successfully only when the requested turn finishes successfully. The caller SHALL NOT need to supply provider settings, a process handle, or a sandbox handle. Each later call on the same binding SHALL continue the conversation of the earlier calls. Cancelling the call SHALL cancel the active turn rather than return a success or a provider failure.

#### Scenario: Completed turn

- **WHEN** a stage submits a prompt and the bound agent finishes the turn successfully
- **THEN** the call completes successfully without exposing provider-specific output to the stage

#### Scenario: Later turn continues the conversation

- **GIVEN** a binding that already ran a turn
- **WHEN** the stage submits another prompt on the same binding
- **THEN** the agent receives it as a continuation of the earlier conversation

#### Scenario: Interrupted turn

- **WHEN** the caller interrupts a turn in progress
- **THEN** the turn is cancelled and the caller observes interruption, not a typed provider failure
