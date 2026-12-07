# Spec Delta

## MODIFIED Requirements

### Requirement: Validate the candidate against the base

The station SHALL validate the incoming Git bundle and require one candidate commit with the fixed base as its only parent. It SHALL reject unsupported tree entries and additions, deletions, or modifications of protected check inputs. Test files SHALL NOT be protected inputs. It SHALL omit newly added paths ignored by the base's tracked ignore rules, not by candidate or host-local rules.

#### Scenario: The bundle does not describe a single child

- **WHEN** a malformed bundle or a bundle with an unexpected ref or parent is submitted
- **THEN** the station rejects it before starting a check or updating a branch

#### Scenario: The candidate adds a submodule

- **WHEN** the candidate contains a Git link instead of an ordinary file, executable, or symlink
- **THEN** the station rejects the candidate before starting a check

#### Scenario: The candidate changes a protected input

- **WHEN** the candidate adds, deletes, or modifies a protected input such as a package manifest, lockfile, or workspace configuration
- **THEN** the station reports `gate-changed` without running the check

#### Scenario: The candidate changes an existing test

- **WHEN** the candidate modifies, deletes, or renames a test file present in the base and changes no protected input
- **THEN** the station validates the candidate and runs the check

#### Scenario: The candidate adds a test

- **WHEN** the candidate adds a new test file and changes no protected input
- **THEN** the station validates the candidate and runs the check

#### Scenario: An addition is ignored by the base

- **WHEN** a candidate adds a path ignored by the base and changes its own ignore rules to allow that path
- **THEN** the new path is omitted from the candidate that will be checked and published

## REMOVED Requirements

### Requirement: Repair a candidate that changes existing tests

**Reason**: Existing tests are no longer protected, so there is nothing to restore.

**Migration**: None; candidates that change tests go straight to the check.

## ADDED Requirements

### Requirement: Report changed existing tests

The station SHALL list the test files present in the base that the last validated candidate modified or deleted, in its outcome and run record.

#### Scenario: Published with a changed test

- **WHEN** a candidate modifies one existing test and passes its check
- **THEN** the outcome is `published` and lists that test as changed

#### Scenario: Only new tests

- **WHEN** a candidate only adds test files
- **THEN** the outcome lists no changed tests

### Requirement: Keep every candidate

The station SHALL fetch each captured candidate commit into the host repository at `refs/loopfab/candidates/build/<id>/<commit>`, list the candidates in order in the run record and outcome, and SHALL NOT delete these refs.

#### Scenario: Gate changed

- **WHEN** a candidate changes a lockfile
- **THEN** the outcome is `gate-changed` and the candidate commit remains reachable from its candidate ref

#### Scenario: Several attempts

- **WHEN** a run makes a repair and finishes `check-failed`
- **THEN** both candidates have refs and the run record lists them in order
