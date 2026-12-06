# Spec Delta

## ADDED Requirements

### Requirement: Wait for approval at a gate

A workflow step MAY be an approval gate. The gate SHALL name the latest published branch and commit of the workflow and wait for a decision, pausing the workflow with exit 6 unless a terminal can ask in place. Each decision SHALL be recorded with the commit it decided on. Gates SHALL NOT count against `maxSteps`.

#### Scenario: Gate waits without a terminal

- **WHEN** a gate is reached and no terminal is attached
- **THEN** the workflow pauses with exit 6 and prints the branch, commit and how to reply with `--answers`

#### Scenario: Nothing to approve

- **WHEN** a gate is reached before any step has published
- **THEN** the workflow ends `stop` and exits 4

### Requirement: Decide a gate with a reply

A reply of `yes` SHALL record `approved`; a blank reply SHALL keep the gate waiting; any other reply SHALL record `rejected` and become the feedback of the next spec step with `feedback: true`.

#### Scenario: Approved

- **WHEN** the user reruns with `--answers` holding `yes`
- **THEN** the gate records `approved` with the commit and the workflow follows the `approved` route

#### Scenario: Rejected with a reason

- **WHEN** the reply is a reason other than `yes` and `rejected` routes to a feedback spec step
- **THEN** the spec is revised with the reason
