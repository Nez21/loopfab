# stations/verify Specification

## Purpose

Verify a built change by running checks the builder cannot see and computing the verdict on the host. This capability starts with the acceptance plan: one named item per scenario the change adds or modifies.

## Requirements

### Requirement: Name each scenario with a token

The verify station SHALL name a scenario `sc:` followed by the first 8 hexadecimal digits of the SHA-256 of its capability, requirement name and scenario name, each trimmed with runs of whitespace collapsed to one space, joined by line feeds.

#### Scenario: Same scenario, different spacing

- **WHEN** two scenarios differ only in leading, trailing or repeated whitespace in their names
- **THEN** they get the same token

#### Scenario: Same title in two requirements

- **WHEN** two requirements of one capability each have a scenario named "No findings"
- **THEN** the two scenarios get different tokens

### Requirement: Plan acceptance from the change's scenarios

The verify station SHALL build an acceptance plan with one item per listed scenario, in the listed order, each carrying its token, capability, requirement, scenario name, operation and text, and a digest `sha256:<hex>` computed over the items sorted by token, so the same scenarios always give the same digest.

#### Scenario: Plan two scenarios

- **WHEN** the spec port lists two scenarios
- **THEN** the plan has two items in that order, each with its token, and a digest

#### Scenario: Reordered scenarios

- **WHEN** the same scenarios are listed in a different order
- **THEN** the digest is unchanged

### Requirement: Refuse a plan with clashing tokens

The verify station SHALL refuse an acceptance plan in which two scenarios get the same token, and the error SHALL list each shared token with the scenarios that share it.

#### Scenario: Duplicate scenario

- **WHEN** the same capability, requirement and scenario name are listed twice
- **THEN** planning fails and the error names the token and both scenarios

### Requirement: Plan the scenarios of a built change

The verify station SHALL find the change folder through the spec port, and when it is absent at the build commit SHALL finish as `skipped`. Otherwise it SHALL run the spec port's scenarios command in a fresh offline VM of the agent image at the build commit and plan its output. An empty plan SHALL finish as `skipped`; a failed command, unreadable output or clashing tokens SHALL finish as `plan-failed` with a detail.

#### Scenario: No spec change

- **WHEN** the build commit has no folder for the change
- **THEN** verify finishes as `skipped` without starting an agent

#### Scenario: Clashing tokens

- **WHEN** two listed scenarios get the same token
- **THEN** verify finishes as `plan-failed` and the detail names the token

### Requirement: Write acceptance tests in a separate session

The verify station SHALL start an agent session on the build commit and ask for one test per plan item, with the item's `[sc:<8hex>]` token in the name of the test itself, assertions taken from the scenario's THEN clause, and new files under the configured acceptance paths only.

#### Scenario: Prompt lists the plan

- **WHEN** the plan has two items
- **THEN** the prompt names both tokens with their scenario text and the allowed paths

### Requirement: Accept only added test files

The verify station SHALL accept a candidate only when every changed path is a newly added regular file matching an acceptance path, has no whitespace or shell characters in its path, and is not runner configuration: a name starting with `.`, `conftest.py`, `package.json`, `pytest.ini`, `tox.ini` or a name containing `.config.`. A rejected or empty candidate SHALL use a repair turn, and with none left SHALL finish as `invalid-candidate` naming the path.

#### Scenario: Modified source file

- **WHEN** the candidate changes an existing source file and no repair is left
- **THEN** verify finishes as `invalid-candidate` naming that file

#### Scenario: Runner configuration

- **WHEN** the candidate adds `test/vitest.config.ts` under an acceptance path
- **THEN** the candidate is rejected

#### Scenario: Path with a space

- **WHEN** the candidate adds `tests/greet by name.test.js`
- **THEN** the candidate is rejected

### Requirement: Run acceptance tests on base and head

The verify station SHALL lay the accepted files over the base tree and over the build tree and run each in a fresh offline VM of the check image with the configured command, `LOOPFAB_TEST_FILES` listing the files separated by spaces and `LOOPFAB_JUNIT` naming the JUnit file, and SHALL export that file before the VM stops.

#### Scenario: Two runs

- **WHEN** a candidate is accepted
- **THEN** the command runs once on the base tree and once on the build tree, each with the test files present

### Requirement: Read JUnit results by token

The verify station SHALL give each JUnit test case the state `error`, `failure`, `skipped` or `pass`, in that order of precedence by its child elements, and the token of the last `[sc:<8hex>]` in its name. Cases sharing a token SHALL combine to the worst state. Tokens matching no plan item SHALL be reported as orphans.

#### Scenario: Token in a nested name

- **WHEN** a test case is named `cart [sc:00000001] > adds an item [sc:0000abcd]`
- **THEN** it counts for `sc:0000abcd` only

#### Scenario: Orphan test

- **WHEN** a test case carries a token no plan item has
- **THEN** the token is reported as an orphan and changes no verdict

### Requirement: Treat a run without readable results as blocked

The verify station SHALL treat a run as blocked when it times out, writes no JUnit file, writes one it cannot read, or exits non-zero without a failing or erroring test case. It SHALL never take a passing result from the exit code.

#### Scenario: Exit zero without a report

- **WHEN** the head run exits 0 and writes no JUnit file
- **THEN** every item is `blocked`

### Requirement: Judge each scenario from base and head

The verify station SHALL give an item `blocked` when the head run is blocked, `missing` with no head case, `inconclusive` when skipped on head, `fail` when it fails on head (a regression if it passed on base), and `pass` when it passes on head and fails or has no case on base. Passing on both SHALL be `inconclusive` for an added scenario and `pass` for a modified one. Passing on head with a skipped or blocked base SHALL be `inconclusive`.

#### Scenario: Fails on base, passes on head

- **WHEN** a scenario's test fails on base and passes on head
- **THEN** the item passes

#### Scenario: Passes on both for an added scenario

- **WHEN** a test for an added scenario passes on base and head
- **THEN** the item is `inconclusive` with the reason that it passes on base

#### Scenario: Test file fails to load on base

- **WHEN** the base JUnit has no case for a scenario and head passes it
- **THEN** the item passes

### Requirement: Compute the verify outcome

The verify station SHALL finish as `failed` when any item fails, else `blocked` when any is blocked, else `inconclusive` when any is missing or inconclusive or none passed, else `passed`. A failing item SHALL carry the test case's message cut to 500 characters, never the test source.

#### Scenario: One fails, one blocked

- **WHEN** one item fails and another is blocked
- **THEN** the outcome is `failed`

### Requirement: Repair missing and weak tests

The verify station SHALL continue the agent session for missing or inconclusive items and for a rejected candidate, naming the items, reasons and messages, up to the configured number of repairs. It SHALL never ask the agent to repair a failing or blocked item.

#### Scenario: Missing test repaired

- **WHEN** a test is missing after the first round and one repair is allowed
- **THEN** the agent gets a repair turn naming that item and the rounds run again

#### Scenario: Failing item

- **WHEN** an item fails on head
- **THEN** no repair turn is started for it

### Requirement: Freeze and publish the acceptance tests

After the last round the verify station SHALL commit the accepted files on top of the build commit and publish the commit as `loopfab/verify/<id>`, creating the branch when absent and otherwise moving it only from the commit it recorded. A moved branch SHALL finish as `branch-conflict`. The build branch SHALL never contain the tests.

#### Scenario: Published tests

- **WHEN** verify finishes after accepting tests
- **THEN** `loopfab/verify/<id>` points at a commit whose parent is the build commit and which adds only the test files

### Requirement: Rerun frozen tests on a new build

The verify station SHALL keep a run record in the `verify` namespace with the base, plan digest, frozen files, base results and each round. A run with the same base and plan digest and a new build commit SHALL lay the frozen files over it, reuse the base results and start no agent. A frozen path that exists at the new build commit SHALL block the run. A different base or plan digest SHALL start a new record.

#### Scenario: Build fixed a failure

- **WHEN** verify failed and runs again on a new build commit with the same plan
- **THEN** only the head tests run, no agent turn starts and the new round is recorded

#### Scenario: Same build again

- **WHEN** verify runs again on a build commit whose round is recorded
- **THEN** it returns the recorded outcome without running anything

#### Scenario: Quota pause

- **WHEN** the agent stops on quota
- **THEN** the outcome is `quota` and the next run resumes the saved session

### Requirement: Give acceptance VMs their tree's dependencies

When the repository config has a `dependencies:` section, the verify station SHALL unpack the delta for the check image and the key of each run's tree (the base tree or the build tree) into that run's VM before the acceptance command. The VMs SHALL stay offline. A fetch failure SHALL make that run unusable, like a run that times out: on the build tree the verify step SHALL end `blocked` with the fetch output, and on the base tree the base SHALL count as unusable.

#### Scenario: Build adds a library

- **GIVEN** a build tree whose lockfile adds `kleur@4.1.5`
- **WHEN** acceptance tests run on base and head
- **THEN** the head VM gets the build tree's delta, the base VM gets the base tree's delta, and both runs are offline

#### Scenario: Build tree does not fetch

- **GIVEN** the build tree's fetch exits non-zero
- **WHEN** the verify step runs
- **THEN** the head tests do not run, and the step ends `blocked` with the fetch command and its output

#### Scenario: Base tree does not fetch

- **GIVEN** the base tree's fetch exits non-zero and the head tests pass
- **WHEN** the verify step runs
- **THEN** the items are `inconclusive` with reason `base-unusable`
