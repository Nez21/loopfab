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

### Requirement: Accept only added test files

The verify station SHALL accept a candidate only when every changed path is a newly added regular file matching an acceptance path, does not start with `-`, has no whitespace or shell characters, and is not runner configuration: a name starting with `.`, `conftest.py`, `package.json`, `pytest.ini`, `tox.ini` or a name containing `.config.`. A rejected or empty candidate SHALL use a repair turn, and with none left SHALL finish as `invalid-candidate` naming the path.

#### Scenario: Modified source file

- **WHEN** the candidate changes an existing source file and no repair is left
- **THEN** verify finishes as `invalid-candidate` naming that file

#### Scenario: Runner configuration

- **WHEN** the candidate adds `test/vitest.config.ts` under an acceptance path
- **THEN** the candidate is rejected

#### Scenario: Path with a space

- **WHEN** the candidate adds `tests/greet by name.test.js`
- **THEN** the candidate is rejected

#### Scenario: Path that reads as an option

- **GIVEN** the acceptance path `**/*.test.ts`
- **WHEN** the candidate adds `--config=evil.test.ts`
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

The verify station SHALL give an item `blocked` when the head run is blocked, `missing` with no head case unless a frozen rerun lost it, `inconclusive` when skipped on head, `fail` when it fails on head (a regression if it passed on base), and `pass` when it passes on head and fails or has no case on base. Passing on both SHALL be `inconclusive` for an added scenario and `pass` for a modified one. Passing on head with a skipped or blocked base SHALL be `inconclusive`.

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

The verify station SHALL finish as `failed` when any item fails, there is a regression, or conformance has a `critical` or `high` finding; else `blocked` when any item is blocked or the earlier tests' run has no readable results; else `inconclusive` when any is missing or inconclusive or none passed; else `passed`. A failing item SHALL carry the test case's message cut to 500 characters, never the test source. An unreadable earlier-tests run SHALL add the detail `regression run: <reason>`.

#### Scenario: One fails, one blocked

- **WHEN** one item fails and another is blocked
- **THEN** the outcome is `failed`

#### Scenario: Regression with all scenarios passing

- **WHEN** every item passes and there is one regression
- **THEN** the outcome is `failed`

#### Scenario: Earlier tests time out

- **WHEN** every item passes and the earlier tests' run times out
- **THEN** the outcome is `blocked` with a `regression run:` detail

#### Scenario: Serious conformance finding

- **WHEN** every item passes and conformance reports one `high` finding
- **THEN** the outcome is `failed`

#### Scenario: Minor conformance finding

- **WHEN** every item passes and conformance reports only `medium` and `low` findings
- **THEN** the outcome is `passed` and the findings are listed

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

### Requirement: Freeze and publish the acceptance tests

After the last round the verify station SHALL commit the accepted files on top of the build commit and publish the commit as `loopfab/verify/<id>`, creating the branch when absent and otherwise moving it only from the commit it recorded, which a new plan or build SHALL keep. A moved branch SHALL finish as `branch-conflict`. The build branch SHALL never contain the tests.

#### Scenario: Published tests

- **WHEN** verify finishes after accepting tests
- **THEN** `loopfab/verify/<id>` points at a commit whose parent is the build commit and which adds only the test files

#### Scenario: Quota pause after a new plan

- **GIVEN** verify published tests, the plan changed and the next verify run paused on quota
- **WHEN** verify resumes and accepts new tests
- **THEN** `loopfab/verify/<id>` moves from the earlier tests to the new ones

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

### Requirement: Rerun earlier acceptance tests on head

After the head run, the verify station SHALL run the earlier acceptance tests, meaning the files in the head tree under the acceptance paths that the candidate did not add and that are not retired, in one more offline VM on head with the acceptance command and the head tree's dependency delta. It SHALL do so on a frozen rerun too. It SHALL start no such VM when there are no earlier files or the head run is blocked.

#### Scenario: Earlier tests run on head

- **GIVEN** a head tree with an earlier acceptance file and a candidate that adds one file
- **WHEN** verify runs
- **THEN** a third test VM runs only the earlier file on head

#### Scenario: No earlier tests

- **GIVEN** a head tree with no files under the acceptance paths besides the candidate's
- **WHEN** verify runs
- **THEN** it starts only the base and head test VMs

### Requirement: Report regressions

A failed or errored case in the earlier tests SHALL be a regression, carrying its token, or its name when it has none, and its message cut to 500 characters. A case whose token is in the plan SHALL be ignored. The station SHALL store the regressions in the round and the outcome, and SHALL NOT ask the verify agent to repair them.

#### Scenario: Earlier scenario breaks

- **GIVEN** an earlier test for `sc:aaaaaaaa`, which is not in the plan, fails on head
- **WHEN** verify finishes
- **THEN** the outcome lists a regression for `sc:aaaaaaaa` with the failure message

#### Scenario: Scenario the change modifies

- **GIVEN** an earlier test for a token that is in the plan fails on head
- **WHEN** verify finishes
- **THEN** no regression is reported for that token

#### Scenario: Earlier test file does not load

- **GIVEN** an earlier test file fails to load on head and the runner reports one failing case without a token
- **WHEN** verify finishes and every planned scenario passes
- **THEN** the outcome is `failed` with a regression that carries the case's name and message

### Requirement: Check disputes on a frozen rerun

The verify input MAY carry the text of a disputes file. On a frozen rerun, the station SHALL read lines `- [sc:xxxxxxxx] "<quote>" <reason>`. A dispute SHALL be valid when its token names a plan scenario whose verdict was `fail` in the previous round, no earlier line names its token, its quote is non-empty and appears in that scenario's text with runs of whitespace collapsed, and its reason has 1 to 500 characters. A run that isn't a frozen rerun SHALL ignore the disputes.

#### Scenario: Valid dispute

- **WHEN** a dispute names a scenario that failed in the previous round and quotes its text
- **THEN** the dispute goes to the ruling turn

#### Scenario: Not a frozen rerun

- **WHEN** the plan digest changed and the verify input carries disputes
- **THEN** the disputes are ignored and new tests are written

### Requirement: Reject invalid disputes

Every non-blank line of the disputes text that isn't a valid dispute SHALL be recorded as a `rejected` dispute with a detail, and SHALL change nothing else.

#### Scenario: Quote not in the scenario

- **WHEN** a dispute for a failed scenario quotes text the scenario doesn't contain
- **THEN** the dispute is `rejected` with a detail naming the quote, and the frozen tests rerun as usual

#### Scenario: Scenario passed last round

- **WHEN** a dispute names a scenario that passed in the previous round
- **THEN** the dispute is `rejected`

### Requirement: Rule on disputes in a fresh turn

Valid disputes SHALL go to one turn of a new verify agent session on the head commit. The prompt SHALL give, for each disputed scenario, its text, the builder's quote and reason, the source of each frozen test file that names its token, and its last failure message. Quota and agent errors SHALL end verify as they do in other turns.

#### Scenario: Judge sees the test

- **WHEN** a valid dispute names `sc:aaaaaaaa`, which `tests/greet.test.js` names
- **THEN** the ruling prompt contains the scenario text, the dispute, the source of `tests/greet.test.js` and the last failure message

### Requirement: Read dispute rulings

The ruling agent SHALL write `.loopfab-verify/rulings.md` with lines `- [sc:xxxxxxxx] <ruling>: <reason>`, where the ruling is `test-wrong`, `code-wrong` or `spec-ambiguous`. A valid dispute without a readable ruling line SHALL be ruled `code-wrong`, including when the turn changes nothing.

#### Scenario: No ruling written

- **WHEN** the ruling turn changes nothing
- **THEN** every valid dispute is ruled `code-wrong` and the frozen tests rerun

### Requirement: End verify on an ambiguous scenario

When any dispute is ruled `spec-ambiguous`, verify SHALL end `plan-disputed` without running tests.

#### Scenario: Spec ambiguous

- **WHEN** a dispute is ruled `spec-ambiguous`
- **THEN** verify ends `plan-disputed` listing the dispute, and no test VM starts

### Requirement: Rewrite tests ruled wrong

When no dispute is ruled `spec-ambiguous` and any is ruled `test-wrong`, the station SHALL not reuse the frozen tests. It SHALL commit the head tree with the frozen files laid over it, open the verify agent on that commit with a prompt naming each `test-wrong` scenario and its ruling reason, and treat the candidate as new tests, with base and head runs, repairs and publishing.

#### Scenario: Test wrong

- **WHEN** a dispute is ruled `test-wrong`
- **THEN** the verify agent rewrites the tests starting from the frozen files, the new tests run on base and head, and `loopfab/verify/<id>` moves to the new tests

### Requirement: Record disputes

The round and the outcome SHALL list every dispute with its token, its ruling (`test-wrong`, `code-wrong`, `spec-ambiguous` or `rejected`) and its reason or detail.

#### Scenario: Code wrong

- **WHEN** every dispute is ruled `code-wrong`
- **THEN** the frozen tests rerun and the outcome lists the rulings

### Requirement: Check conformance after the tests

When the verify input describes a conformance check and its folder exists at head, the station SHALL run one read-only `verify-conformance` turn after the tests: after the base, head and regression runs of the final attempt, and after the head run of a frozen rerun. The turn SHALL get head read-only, the diff from base, the changed files and each scenario's verdict from that run.

#### Scenario: Built spec change

- **WHEN** verify finishes its test runs and the described change folder is at head
- **THEN** a `verify-conformance` turn runs and its prompt lists each scenario token with its verdict

#### Scenario: No change folder

- **WHEN** the described folder is not at head
- **THEN** no conformance turn runs

#### Scenario: Frozen rerun

- **WHEN** verify reruns frozen tests on a new build of a spec change
- **THEN** a conformance turn runs after the head run

### Requirement: Skip conformance when verify cannot judge

The station SHALL NOT run the conformance turn when verify ends `blocked`, `plan-disputed`, `invalid-candidate`, `agent-error` or quota before it.

#### Scenario: Blocked head

- **WHEN** the head run has no readable results
- **THEN** verify ends `blocked` and no conformance turn runs

### Requirement: Keep anchored conformance findings

A conformance finding that quotes code SHALL be kept only if the quote is found in that file at head, and SHALL carry the line range. A finding without a quote SHALL be kept without a location. Dropped findings SHALL be counted as unanchored.

#### Scenario: Quote not found

- **WHEN** a conformance finding quotes code that is not in the named file at head
- **THEN** the finding is dropped and counted as unanchored

### Requirement: Record conformance

The station SHALL record the conformance result in the round and the outcome: `checked` with its findings and unanchored count, or `not-checked` when the turn writes no valid report or its agent fails. Quota SHALL pause verify; a rerun SHALL skip the turn when the round already has a result.

#### Scenario: Missing report

- **WHEN** the conformance turn writes no valid report and every scenario passes
- **THEN** verify ends `passed` with conformance `not-checked`

#### Scenario: Quota during conformance

- **WHEN** the conformance turn hits quota and verify is rerun
- **THEN** the conformance turn runs again and the agent writes no new tests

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

### Requirement: Define conformance severities

The conformance turn's prompt SHALL define the severities. `critical`: a described behaviour is broken with lost data, exposed secrets or a crash. `high`: a requirement, scenario, task or design decision of the change is not met for the input it describes. `medium`: an edge case or input the change does not describe, or a departure with no effect on described behaviour. `low`: naming, clarity or style. When unsure, the prompt SHALL ask for the lower level.

#### Scenario: Severity definitions

- **WHEN** the `verify-conformance` turn starts
- **THEN** its prompt defines `critical`, `high`, `medium` and `low`, says that a finding about input the change does not describe is `medium` at most, and asks for the lower level when unsure

### Requirement: Tell the verify agent about retired files

The verify prompt SHALL list the retired files and say that cases in them for scenarios that still exist may be written again in new files.

#### Scenario: Prompt lists retired files

- **WHEN** one earlier file is retired
- **THEN** the prompt names that file

### Requirement: Verify a change that only removes scenarios

When the plan has no items but there are retired files, the station SHALL start no agent, publish head without the retired files as the tests branch, rerun the remaining earlier tests and end `passed` when nothing regresses. With no items and no retired files it SHALL end `skipped` as before.

#### Scenario: Removal-only change

- **GIVEN** a change that only removes a requirement, and one earlier file that tests it
- **WHEN** verify runs
- **THEN** no agent session starts, the tests branch lacks that file, and verify ends `passed`

### Requirement: Retire the tests of removed and modified scenarios

Removed scenarios SHALL NOT be plan items. The token of a removed scenario that is not a plan token SHALL be retired, and so SHALL the token of every modified plan item. Each earlier acceptance file at head whose content contains `[<token>]` for a retired token SHALL be a retired file: the station SHALL leave it out of the base, head, regression and published trees, record its path, mode and blob, and leave it out again on a frozen rerun.

#### Scenario: Earlier test of a removed scenario

- **GIVEN** an earlier acceptance file names `sc:aaaaaaaa` and the change removes that scenario
- **WHEN** verify runs
- **THEN** the file is not in the published tests tree, the regression run doesn't run it, and the outcome lists it as retired

#### Scenario: Earlier test of a modified scenario

- **GIVEN** an earlier acceptance file names `sc:bbbbbbbb` and the change modifies the requirement of that scenario
- **WHEN** verify runs
- **THEN** the file is not in the published tests tree and the outcome lists it as retired, and the new tests for `sc:bbbbbbbb` are run on base and head

#### Scenario: Scenario removed and added again

- **WHEN** the change removes a requirement and adds one with the same name and scenarios
- **THEN** their tokens are plan items and no file is retired

### Requirement: Leave acceptance test tasks out of conformance

The conformance prompt SHALL name the configured acceptance test paths, say that verify owns the files that match them, and tell the agent not to report a task, requirement or design decision that asks for changes to those files.

#### Scenario: Conformance prompt names acceptance paths

- **GIVEN** the acceptance paths are `tests/**`
- **WHEN** verify runs the conformance turn
- **THEN** its prompt names `tests/**` and says not to report tasks about changing those files

### Requirement: Fail scenarios that a rerun loses

On a frozen rerun, an item that has no case on head but had one in an earlier round SHALL be `fail`. Its message SHALL list the failing cases without a token in the head run, by name and message, cut to 500 characters. An item that never had a case SHALL stay `missing`, and a `not-testable` item SHALL stay `not-testable`.

#### Scenario: Frozen test file does not load

- **GIVEN** a scenario failed in the first round and a repair makes the frozen test file fail to load
- **WHEN** verify reruns the frozen tests
- **THEN** the item is `fail` with the load error as its message, and the outcome is `failed`

#### Scenario: Test never existed

- **WHEN** frozen tests rerun and an item had no case in any earlier round
- **THEN** the item is `missing`

### Requirement: Refuse earlier test paths that read as options

The verify station SHALL NOT run the earlier tests when the path of one of them starts with `-` or contains whitespace. It SHALL treat them as a run without readable results, with a detail that names the path.

#### Scenario: Build adds an option as a test file

- **GIVEN** a head tree with an earlier acceptance file `tests/a --config=evil.test.ts`
- **WHEN** verify runs and every planned scenario passes
- **THEN** no VM runs the earlier tests, and the outcome is `blocked` with a `regression run:` detail that names the file

#### Scenario: Brackets in a path

- **GIVEN** a head tree with the earlier acceptance file `tests/[id].test.ts`
- **WHEN** verify runs
- **THEN** the earlier tests run

### Requirement: Leave out retired tests in every object format

The verify station SHALL leave retired tests out of the trees it runs and publishes in repositories with SHA-1 and with SHA-256 object names.

#### Scenario: Retired test in a SHA-256 repository

- **GIVEN** a repository with SHA-256 object names and an earlier acceptance test of a removed scenario
- **WHEN** the change is verified
- **THEN** the tests run without that file, and the published tree does not hold it
