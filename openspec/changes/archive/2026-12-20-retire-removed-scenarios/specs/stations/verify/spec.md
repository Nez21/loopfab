## ADDED Requirements

### Requirement: Retire the tests of removed scenarios

Removed scenarios SHALL NOT be plan items. The token of a removed scenario that is not a plan token SHALL be retired. Each earlier acceptance file at head whose content contains `[<token>]` for a retired token SHALL be a retired file: the station SHALL leave it out of the base, head, regression and published trees, record its path, mode and blob, and leave it out again on a frozen rerun.

#### Scenario: Earlier test of a removed scenario

- **GIVEN** an earlier acceptance file names `sc:aaaaaaaa` and the change removes that scenario
- **WHEN** verify runs
- **THEN** the file is not in the published tests tree, the regression run doesn't run it, and the outcome lists it as retired

#### Scenario: Scenario removed and added again

- **WHEN** the change removes a requirement and adds one with the same name and scenarios
- **THEN** their tokens are plan items and no file is retired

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

## MODIFIED Requirements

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
