# stations/archive Delta

## ADDED Requirements

### Requirement: Move the build branch once

The station SHALL create the archive commit and the tests commit before it changes the build branch, and SHALL then move the branch in one update from the build commit to the last of them. When anything fails before that update, the branch SHALL still point at the build commit, so that the step can run again.

#### Scenario: Tests commit cannot be created

- **GIVEN** a build commit with a change folder and one acceptance test file to merge
- **WHEN** the archive command succeeds and creating the tests commit fails
- **THEN** the build branch still points at the build commit, and a second run of the step ends `archived`

#### Scenario: One publication

- **WHEN** a change is archived and two test files are merged
- **THEN** the station reports one publication, with the tests commit

### Requirement: Recognise test files by their exact path

The station SHALL compare the path, mode and blob of a test file with the build commit for every path that Git can store as UTF-8, and SHALL add and remove test files in repositories with SHA-1 and with SHA-256 object names.

#### Scenario: Non-ASCII name already present

- **GIVEN** a build commit that holds `tests/tést.test.ts`
- **WHEN** the same file with the same blob and mode is given as a test to merge
- **THEN** the file is skipped and the station does not end `invalid-candidate`

#### Scenario: Retired file in a SHA-256 repository

- **GIVEN** a repository with SHA-256 object names
- **WHEN** one retired file is given and the build commit holds it with the same blob
- **THEN** the tests commit lacks that file and the station ends `archived` with 1 file removed

## MODIFIED Requirements

### Requirement: Check and publish the archive

The station SHALL end `invalid-candidate` when the archive changed a path outside the allowed prefixes, left the change folder in place, produced no change, or holds an entry that is not a regular file, executable or symlink. Otherwise it SHALL put the archive commit on the build branch with compare-and-swap from the build commit and end `archived`; a branch that no longer points at the build commit SHALL end `branch-conflict`.

#### Scenario: Archived

- **WHEN** the archive moves the change folder and updates specs only under the allowed prefixes, and no tests are given
- **THEN** the build branch points at a host-authored archive commit whose parent is the build commit

#### Scenario: Path outside the allowed prefixes

- **WHEN** the archive changes a file outside the allowed prefixes
- **THEN** the station ends `invalid-candidate` with that path and the branch is unchanged

#### Scenario: Branch moved

- **WHEN** the build branch no longer points at the build commit
- **THEN** the station ends `branch-conflict`
