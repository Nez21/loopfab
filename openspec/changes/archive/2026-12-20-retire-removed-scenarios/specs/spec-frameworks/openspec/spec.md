## REMOVED Requirements

### Requirement: List the scenarios of an OpenSpec change

**Reason**: Replaced by "List the scenarios a change adds or modifies", which drops the rule that REMOVED and RENAMED deltas give no scenarios.

**Migration**: None.

## ADDED Requirements

### Requirement: List the scenarios a change adds or modifies

The OpenSpec adapter's `scenarios(id)` SHALL give a command that prints the change's spec deltas as JSON with `openspec show`, to run in the guest, and a reader that returns, in delta order, every scenario of each ADDED or MODIFIED requirement with its capability, requirement name, scenario name, operation and text. The reader SHALL fail with a spec error when the change is unknown, the command exits other than 0, or the output is unreadable.

#### Scenario: Added and modified requirements

- **WHEN** the change adds one requirement with two scenarios and modifies one with three
- **THEN** the reader returns five scenarios, each with its capability and requirement and the operation `added` or `modified`

#### Scenario: Unknown change

- **WHEN** `openspec show` reports the change unknown
- **THEN** the reader fails with a spec error naming the change

### Requirement: List the scenarios a change removes

The command SHALL also print, for each capability with a delta whose main spec exists, that spec as JSON. The reader SHALL return with the operation `removed`, and the text from the main spec, every main-spec scenario of a REMOVED requirement, of the old name of a RENAMED requirement, and of a MODIFIED requirement whose new text no longer lists it.

#### Scenario: Removed requirement

- **GIVEN** the main spec's requirement `Old thing` has two scenarios
- **WHEN** the change removes `Old thing`
- **THEN** the reader returns both scenarios with the operation `removed`

#### Scenario: Renamed requirement

- **WHEN** the change renames a requirement with one scenario
- **THEN** the reader returns that scenario under the old requirement name with the operation `removed`

#### Scenario: Scenario dropped from a modified requirement

- **GIVEN** the main spec's requirement has scenarios `A` and `B`
- **WHEN** the change modifies it and keeps only `A`
- **THEN** the reader returns `A` as `modified` and `B` as `removed`
