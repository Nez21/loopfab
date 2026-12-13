## ADDED Requirements

### Requirement: List the scenarios of an OpenSpec change

The OpenSpec adapter's `scenarios(id)` SHALL give a command that prints the change's spec deltas as JSON with `openspec show`, to run in the guest, and a reader that returns, in delta order, every scenario of each ADDED or MODIFIED requirement with its capability, requirement name, scenario name, operation and text. REMOVED and RENAMED deltas SHALL give no scenarios. The reader SHALL fail with a spec error when the change is unknown, the command exits other than 0, or the output is unreadable.

#### Scenario: Added and modified requirements

- **WHEN** the change adds one requirement with two scenarios and modifies one with three
- **THEN** the reader returns five scenarios, each with its capability and requirement and the operation `added` or `modified`

#### Scenario: Removed and renamed requirements

- **WHEN** the change only removes one requirement and renames another
- **THEN** the reader returns no scenarios

#### Scenario: Unknown change

- **WHEN** `openspec show` reports the change unknown
- **THEN** the reader fails with a spec error naming the change
