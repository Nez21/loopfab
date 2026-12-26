# stations/archive Specification

## Purpose

Archive a built spec change without an agent: run the spec framework's archive command offline on the build commit, check that only spec files changed, and move the build branch onto the archive commit.

## Requirements

### Requirement: Archive a built change with no agent

The archive station SHALL run the spec port's archive command in a fresh VM with no network and no secrets, on a clone of the given build commit, and SHALL capture the result as a commit whose parent is that commit. When the build commit has no change folder it SHALL start no VM, and SHALL end `skipped` when it also has no acceptance test file to merge or remove.

#### Scenario: Nothing to archive

- **WHEN** the build commit has no change folder for the work item and no tests are given
- **THEN** the station ends `skipped`

#### Scenario: Command fails

- **WHEN** the archive command exits non-zero or times out
- **THEN** the station ends `archive-failed` with the command's output and publishes nothing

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

### Requirement: Merge acceptance tests

The station SHALL accept the tests of a passed verify step: a commit, the files it added and the retired files it removed, each with a path, mode and blob. After the archive commit, or on the build commit when there is no change folder, it SHALL add and remove those files in one more commit with the given tests message. The station SHALL end `archived` with the numbers of files merged and removed whenever it moved the branch.

#### Scenario: Tests merged after the archive

- **WHEN** the archive succeeds and two test files are given
- **THEN** the build branch points at a tests commit whose parent is the archive commit, it holds both files, and the station ends `archived` with 2 files merged

#### Scenario: Tests merged without a change folder

- **WHEN** the build commit has no change folder and one test file is given
- **THEN** the build branch points at a tests commit whose parent is the build commit, and the station ends `archived` with 1 file merged

#### Scenario: Retired file removed

- **WHEN** one retired file is given and the build commit holds it with the same blob
- **THEN** the tests commit lacks that file and the station ends `archived` with 1 file removed

### Requirement: Refuse conflicting acceptance tests

When merging tests, a file already present with the same blob and mode SHALL be skipped, and a file present with other content SHALL end the station `invalid-candidate` with that path and leave the branch unchanged. A retired file already gone SHALL be skipped, and one present with another blob SHALL end the station the same way.

#### Scenario: Same file already present

- **WHEN** the build commit already holds a given test file with the same blob and mode
- **THEN** that file is not counted and no commit is made for it

#### Scenario: Conflicting file

- **WHEN** the build commit holds a given test file's path with other content
- **THEN** the station ends `invalid-candidate` with that path and the branch is unchanged

#### Scenario: Retired file changed

- **WHEN** the build commit holds a retired file's path with another blob
- **THEN** the station ends `invalid-candidate` with that path and the branch is unchanged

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
