## ADDED Requirements

### Requirement: Declare preserved scenarios

The verify station SHALL accept `.loopfab-verify/preserved.md` with the same rules as `.loopfab-verify/not-testable.md`: a new regular file outside the acceptance paths, lines `- [sc:<8hex>] <reason>` naming a plan item at most once with a reason of at most 500 characters, never laid over a tree or published. A token named in both files SHALL reject the candidate with a detail naming the line.

#### Scenario: Preserved declaration accepted

- **WHEN** the candidate adds a test for `[sc:0000abcd]` and `.loopfab-verify/preserved.md` with `- [sc:0000abcd] the listing without --stage is unchanged`
- **THEN** the candidate is accepted with the test file

#### Scenario: Declared twice

- **WHEN** the same token is in both `.loopfab-verify/preserved.md` and `.loopfab-verify/not-testable.md`
- **THEN** the candidate is rejected and the detail names the line in `.loopfab-verify/preserved.md`

### Requirement: Judge preserved scenarios

The verify station SHALL give a preserved item whose test passes on base and on head the verdict `pass` with the reason `preserved` and the declaration's reason as its message. Every other preserved item SHALL be judged like an undeclared one.

#### Scenario: Preserved and passes on both

- **WHEN** `[sc:0000abcd]` is declared preserved with the reason `the listing is unchanged` and its test passes on base and head
- **THEN** the item is `pass` with reason `preserved` and message `the listing is unchanged`

#### Scenario: Preserved without a test

- **WHEN** a preserved item has no case on head
- **THEN** the item is `missing`

#### Scenario: Preserved and fails on head

- **WHEN** a preserved item's test fails on head
- **THEN** the item is `fail`

#### Scenario: Outcome passes

- **WHEN** every other item passes and one preserved item passes on base and head
- **THEN** the outcome is `passed`

## MODIFIED Requirements

### Requirement: Write acceptance tests in a separate session

The verify station SHALL start an agent session on the build commit and ask for one test per plan item, with the item's `[sc:<8hex>]` token in the name of the test itself, assertions taken from the scenario's THEN clause, and new files under the configured acceptance paths only. The prompt SHALL also explain how to declare a scenario not testable and how to declare a scenario that only keeps existing behaviour preserved, and that each declaration needs a reason.

#### Scenario: Prompt lists the plan

- **WHEN** the plan has two items
- **THEN** the prompt names both tokens with their scenario text and the allowed paths

#### Scenario: Prompt explains declarations

- **WHEN** the verify agent is asked for tests
- **THEN** the prompt names `.loopfab-verify/not-testable.md` and its line format

#### Scenario: Prompt explains preserved declarations

- **WHEN** the verify agent is asked for tests
- **THEN** the prompt names `.loopfab-verify/preserved.md` and says a preserved scenario still needs its test

### Requirement: Rerun frozen tests on a new build

The verify station SHALL keep a run record in the `verify` namespace with the base, plan digest, frozen files, frozen declarations, base results and each round. A run with the same base and plan digest and a new build commit SHALL lay the frozen files over it, reuse the frozen declarations and the base results, and start no agent unless it has valid disputes. A frozen path that exists at the new build commit SHALL block the run. A different base or plan digest SHALL start a new record.

#### Scenario: Build fixed a failure

- **WHEN** verify failed and runs again on a new build commit with the same plan and no disputes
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

#### Scenario: Frozen preserved declaration

- **WHEN** frozen tests rerun on a new build and a preserved item's test passes on base and head
- **THEN** the item is `pass` with reason `preserved` without an agent turn
