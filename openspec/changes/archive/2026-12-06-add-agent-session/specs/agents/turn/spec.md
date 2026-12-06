# Spec Delta

## ADDED Requirements

### Requirement: Save and restore the conversation

The service SHALL return the bound conversation as a map of relative file paths to bytes when asked to save, or nothing when no turn has started a conversation. Restoring such files into a fresh binding SHALL make the next turn continue that conversation. Restoring into a binding that already has a conversation SHALL fail with an `AgentError` with reason `configuration`.

#### Scenario: Continue in another VM

- **GIVEN** a conversation saved from a binding in one VM
- **WHEN** a stage restores it into a fresh binding in another VM and submits a prompt
- **THEN** the turn continues the saved conversation

#### Scenario: Nothing to save

- **WHEN** a stage saves a binding that has not started a turn
- **THEN** the result is empty

#### Scenario: Restore into a used binding

- **WHEN** a stage restores files into a binding that has already run a turn
- **THEN** the call fails with reason `configuration` and the binding keeps its conversation
