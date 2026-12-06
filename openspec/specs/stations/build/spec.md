# stations/build Specification

## Purpose

Turn one agent attempt into a checked local Git candidate without letting the agent publish or run candidate code on the host.

## Requirements

### Requirement: Capture one build attempt from a fixed base

The station SHALL use a caller-selected local Git commit as the base, prepare a writable agent checkout from a read-only source, and run one Agent turn for the work item. It SHALL NOT use the host checkout or index as a source of candidate changes. Quota, agent failure, or no changes SHALL end the attempt without starting a check or publishing a branch.

#### Scenario: The host has uncommitted files

- **GIVEN** a fixed base commit and uncommitted files in the host checkout
- **WHEN** the station prepares the agent workspace
- **THEN** the checkout starts from the base commit and excludes the host's uncommitted files

#### Scenario: The agent exhausts quota

- **WHEN** the turn fails with `quota`
- **THEN** the station reports quota without a check or a branch update

#### Scenario: The agent leaves no changes

- **WHEN** the turn succeeds without any publishable changes
- **THEN** the station reports no changes without starting a check

### Requirement: Validate the candidate against the base

The station SHALL validate the incoming Git bundle and require one candidate commit with the fixed base as its only parent. It SHALL reject unsupported tree entries and additions, deletions, or modifications of protected check inputs. Protected check inputs SHALL include test files present in the base. It SHALL omit newly added paths ignored by the base's tracked ignore rules, not by candidate or host-local rules.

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

- **WHEN** the candidate modifies, deletes, or renames a test file present in the base
- **THEN** the station reports `gate-changed` without running the check

#### Scenario: The candidate adds a test

- **WHEN** the candidate adds a new test file and changes no protected input
- **THEN** the station validates the candidate and runs the check

#### Scenario: An addition is ignored by the base

- **WHEN** a candidate adds a path ignored by the base and changes its own ignore rules to allow that path
- **THEN** the new path is omitted from the candidate that will be checked and published

### Requirement: Check the publishable tree in a fresh VM

The station SHALL run the caller's trusted check command against the validated, filtered tree in a fresh microVM with no agent credential or network access. It SHALL use a finite deadline and retain only bounded check output. A nonzero exit or timeout SHALL prevent publication. Check-time changes SHALL NOT change the candidate tree to be published.

#### Scenario: The workspace writes during the check

- **WHEN** the check exits zero after modifying files in its own workspace
- **THEN** any published commit still contains exactly the tree that entered the check, not the check's modifications

#### Scenario: The check does not pass

- **WHEN** the check exits nonzero or exceeds its deadline
- **THEN** the station reports that failure without publishing a branch

### Requirement: Publish one local host-authored commit

Only after the check exits zero SHALL the station create `loopfab/<id>` at one host-authored commit using the checked tree and the fixed base as its only parent. Branch creation SHALL be atomic and SHALL NOT overwrite an existing branch. The station SHALL NOT modify the host checkout, index, or other branches, or push refs.

#### Scenario: The check passes and the target branch is absent

- **WHEN** the station publishes the checked candidate
- **THEN** the new branch points to a host-authored child of the base and the outcome identifies the branch and commit

#### Scenario: A concurrent writer creates the target branch

- **WHEN** the target branch already exists at the time of publication
- **THEN** the station reports a branch conflict and leaves that branch unchanged

### Requirement: Return a bounded outcome and clean up attempt resources

The station SHALL return a structured result identifying the work item, base, and outcome, plus every check that ran, in order. It SHALL release all VMs, temporary files, and temporary refs on success, failure, or interruption. Caller interruption SHALL remain interruption. The result SHALL NOT expose agent prompts, transcripts, or credentials.

#### Scenario: The caller interrupts a running check

- **WHEN** the caller interrupts before publication
- **THEN** the caller observes interruption, the station releases attempt resources, and no branch is created

### Requirement: Report failures with diagnostics

An `agent-error` outcome SHALL carry the agent failure reason and exit code. A station failure SHALL identify its phase and operation and SHALL carry the exit code and a bounded, sanitized detail when the underlying Git, file-system or sandbox step provides them. Detail SHALL NOT contain control characters other than newline and tab, and SHALL NOT expose agent prompts, transcripts, or credentials.

#### Scenario: The agent turn fails

- **WHEN** the turn fails as `agent-error`
- **THEN** the outcome reports the failure reason and any exit code without starting a check

#### Scenario: A host Git step fails

- **WHEN** a host Git command exits nonzero
- **THEN** the failure carries its exit code and the end of its error output with control characters replaced

### Requirement: Repair a failed check in the same session

The station SHALL keep one agent VM and Agent binding for the whole run. When a check fails and fewer than `maxRepairs` repairs have run, it SHALL send the agent a repair prompt naming the check command, its exit code or timeout, and the last 8 KiB of its stdout and stderr, then capture, validate and check the new candidate as a new attempt in a fresh check VM. Only a failed check SHALL start a repair.

#### Scenario: A repair passes the check

- **GIVEN** `maxRepairs` is 2 and the first check fails
- **WHEN** the repaired candidate passes its check
- **THEN** the station publishes it and reports both checks in order

#### Scenario: Repairs run out

- **GIVEN** `maxRepairs` is 1
- **WHEN** both checks fail
- **THEN** the station reports `check-failed` with both checks and creates no branch

#### Scenario: A repair turn hits quota

- **WHEN** the agent reports `quota` during a repair
- **THEN** the station reports `quota` with the checks that already ran
