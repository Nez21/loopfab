# agents/turn Specification

## Purpose

Lets stages request one agent turn and respond to its outcome without depending on a provider or execution environment.

## Requirements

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

### Requirement: Report typed turn failures

The service SHALL report quota or usage-limit exhaustion as `quota` and other expected failures as `agent-error`. An `agent-error` SHALL carry a provider-neutral reason, one of `configuration`, `runtime`, `timeout`, `network`, `protocol`, `turn-failed` or `exit`, and the agent process exit code when one is known. The failure SHALL NOT expose credentials or raw provider payloads.

#### Scenario: Quota exhausted

- **WHEN** the bound agent cannot complete the turn because its quota or usage limit is exhausted
- **THEN** the caller receives a `quota` failure that it can distinguish without examining text

#### Scenario: Other execution failure

- **WHEN** the bound agent fails for a reason other than quota exhaustion
- **THEN** the caller receives an `agent-error` failure with a reason it can distinguish without examining text

### Requirement: Substitute an agent in tests

The package SHALL provide a test implementation of the same service that delegates to a test-supplied handler. The handler SHALL receive the caller's prompt and be able to complete, fail with either typed failure, or be interrupted without a provider, subprocess, sandbox, or network.

#### Scenario: Deterministic caller test

- **GIVEN** a test agent configured to record the prompt and return `quota`
- **WHEN** a stage submits a prompt through the service
- **THEN** the handler receives that prompt and the stage receives the configured failure without invoking a real agent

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

### Requirement: Report the token usage of a turn

A successful turn SHALL report its token usage when the provider gives it: input, cached input, output and reasoning output token counts, and the cache-write input count when known. When the provider gives no usage, the turn SHALL report none rather than zero counts. A failed turn SHALL report no usage.

#### Scenario: Completed turn with usage

- **WHEN** the bound agent finishes a turn and its provider reports 1200 input, 800 cached input, 300 output and 120 reasoning output tokens
- **THEN** the call completes with that usage

#### Scenario: Provider without usage

- **WHEN** the bound agent finishes a turn and its provider reports no usage
- **THEN** the call completes with no usage, not with zero counts
