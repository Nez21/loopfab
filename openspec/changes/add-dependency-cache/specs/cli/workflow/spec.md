## ADDED Requirements

### Requirement: Approve dependency changes

When `dependencies.changes` is `approve` and a build step publishes a build that lists changed dependency files, the workflow SHALL wait for approval before following the build's route, as at an approval gate: it SHALL show the branch, the commit and the changed files, and pause with exit 6 unless a terminal can ask in place. The wait SHALL be recorded as a gate step and SHALL NOT count against `maxSteps`.

#### Scenario: Waits without a terminal

- **GIVEN** `dependencies.changes: approve`
- **WHEN** a build step publishes a build that changed `pnpm-lock.yaml` and no terminal is attached
- **THEN** the workflow pauses with exit 6 and prints the branch, the commit, `pnpm-lock.yaml` and how to reply with `--answers`

#### Scenario: Allowed

- **GIVEN** `dependencies.changes: allow`
- **WHEN** a build step publishes a build that changed key files
- **THEN** the workflow follows the build's route without waiting

### Requirement: Decide dependency changes with a reply

A reply of `yes` SHALL record `approved` and follow the build's route. A blank reply SHALL keep the workflow waiting. Any other reply SHALL record `rejected`, become the workflow feedback, and run a revision of the same build.

#### Scenario: Approved

- **WHEN** the user reruns with `--answers` holding `yes`
- **THEN** the gate records `approved` with the commit and the workflow follows the build step's route

#### Scenario: Rejected with a reason

- **WHEN** the reply is `use the built-in util.styleText instead of kleur`
- **THEN** the build is revised with that reason as feedback, and the workflow waits again if the revision still changes key files
