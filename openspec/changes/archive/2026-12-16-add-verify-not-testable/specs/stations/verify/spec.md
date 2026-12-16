## ADDED Requirements

### Requirement: Declare scenarios not testable

The verify station SHALL accept `.loopfab-verify/not-testable.md` as a new regular file outside the acceptance paths and runner-configuration rules, and SHALL treat a candidate that adds only it as not empty. Each non-blank line SHALL be `- [sc:<8hex>] <reason>`, naming a plan item at most once with a reason of at most 500 characters; anything else SHALL reject the candidate with a detail naming the line. The file SHALL never be laid over a tree or published.

#### Scenario: Declaration only

- **WHEN** the candidate adds only `.loopfab-verify/not-testable.md`
- **THEN** the candidate is accepted with no test files

#### Scenario: Unknown token

- **WHEN** the declaration names a token that no plan item has
- **THEN** the candidate is rejected and the detail names the line

### Requirement: Judge declared scenarios

The verify station SHALL give a declared item with no case on head the verdict `not-testable`, carrying the reason. A head case SHALL win over the declaration. A `not-testable` item SHALL count toward neither passing nor missing.

#### Scenario: Declared scenario

- **WHEN** the candidate declares `[sc:0000abcd] needs a real model` and head has no case for that token
- **THEN** the item is `not-testable` with the message `needs a real model`

#### Scenario: Test case wins

- **WHEN** a declared scenario also has a passing test case on head that fails on base
- **THEN** the item passes

#### Scenario: One passes, one declared

- **WHEN** one item passes and the other is `not-testable`
- **THEN** the outcome is `passed`

### Requirement: Run no tests without test files

When an accepted candidate adds no test file, the verify station SHALL start no test VM and SHALL judge every item from empty base and head results.

#### Scenario: Only a declaration

- **WHEN** the candidate adds only a declaration naming every plan item
- **THEN** no test VM starts, every item is `not-testable` and the outcome is `inconclusive`

## MODIFIED Requirements

### Requirement: Write acceptance tests in a separate session

The verify station SHALL start an agent session on the build commit and ask for one test per plan item, with the item's `[sc:<8hex>]` token in the name of the test itself, assertions taken from the scenario's THEN clause, and new files under the configured acceptance paths only. The prompt SHALL also explain how to declare a scenario not testable, and that a declaration needs a reason.

#### Scenario: Prompt lists the plan

- **WHEN** the plan has two items
- **THEN** the prompt names both tokens with their scenario text and the allowed paths

#### Scenario: Prompt explains declarations

- **WHEN** the verify agent is asked for tests
- **THEN** the prompt names `.loopfab-verify/not-testable.md` and its line format

### Requirement: Repair missing and weak tests

The verify station SHALL continue the agent session for missing or inconclusive items and for a rejected candidate, naming the items, reasons and messages, up to the configured number of repairs. It SHALL never ask the agent to repair a failing, blocked or `not-testable` item.

#### Scenario: Missing test repaired

- **WHEN** a test is missing after the first round and one repair is allowed
- **THEN** the agent gets a repair turn naming that item and the rounds run again

#### Scenario: Failing item

- **WHEN** an item fails on head
- **THEN** no repair turn is started for it

#### Scenario: Declared item

- **WHEN** the only item without a passing test is `not-testable`
- **THEN** no repair turn is started

### Requirement: Rerun frozen tests on a new build

The verify station SHALL keep a run record in the `verify` namespace with the base, plan digest, frozen files, frozen declarations, base results and each round. A run with the same base and plan digest and a new build commit SHALL lay the frozen files over it, reuse the frozen declarations and the base results, and start no agent. A frozen path that exists at the new build commit SHALL block the run. A different base or plan digest SHALL start a new record.

#### Scenario: Build fixed a failure

- **WHEN** verify failed and runs again on a new build commit with the same plan
- **THEN** only the head tests run, no agent turn starts and the new round is recorded

#### Scenario: Same build again

- **WHEN** verify runs again on a build commit whose round is recorded
- **THEN** it returns the recorded outcome without running anything

#### Scenario: Quota pause

- **WHEN** the agent stops on quota
- **THEN** the outcome is `quota` and the next run resumes the saved session

#### Scenario: Frozen declaration

- **WHEN** frozen tests rerun on a new build and an item was declared not testable
- **THEN** the item is `not-testable` again without an agent turn
