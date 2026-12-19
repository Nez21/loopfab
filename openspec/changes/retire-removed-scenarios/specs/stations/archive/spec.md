## MODIFIED Requirements

### Requirement: Archive a built change with no agent

The archive station SHALL run the spec port's archive command in a fresh VM with no network and no secrets, on a clone of the given build commit, and SHALL capture the result as a commit whose parent is that commit. When the build commit has no change folder it SHALL start no VM, and SHALL end `skipped` when it also has no acceptance test file to merge or remove.

#### Scenario: Nothing to archive

- **WHEN** the build commit has no change folder for the work item and no tests are given
- **THEN** the station ends `skipped`

#### Scenario: Command fails

- **WHEN** the archive command exits non-zero or times out
- **THEN** the station ends `archive-failed` with the command's output and publishes nothing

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
