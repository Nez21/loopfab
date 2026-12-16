## MODIFIED Requirements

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

## ADDED Requirements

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
