# stations/archive Specification

## Purpose

Archive a built spec change without an agent: run the spec framework's archive command offline on the build commit, check that only spec files changed, and move the build branch onto the archive commit.

## Requirements

### Requirement: Archive a built change with no agent

The archive station SHALL run the spec port's archive command in a fresh VM with no network and no secrets, on a clone of the given build commit, and SHALL capture the result as a commit whose parent is that commit. It SHALL end `skipped` without starting a VM when the build commit has no change folder.

#### Scenario: Nothing to archive

- **WHEN** the build commit has no change folder for the work item
- **THEN** the station ends `skipped`

#### Scenario: Command fails

- **WHEN** the archive command exits non-zero or times out
- **THEN** the station ends `archive-failed` with the command's output and publishes nothing

### Requirement: Check and publish the archive

The station SHALL end `invalid-candidate` when the archive changed a path outside the allowed prefixes, left the change folder in place, produced no change, or holds an entry that is not a regular file, executable or symlink. Otherwise it SHALL move the build branch from the build commit to the archive commit with compare-and-swap and end `archived`; a branch that no longer points at the build commit SHALL end `branch-conflict`.

#### Scenario: Archived

- **WHEN** the archive moves the change folder and updates specs only under the allowed prefixes
- **THEN** the build branch points at a host-authored archive commit whose parent is the build commit

#### Scenario: Path outside the allowed prefixes

- **WHEN** the archive changes a file outside the allowed prefixes
- **THEN** the station ends `invalid-candidate` with that path and the branch is unchanged

#### Scenario: Branch moved

- **WHEN** the build branch no longer points at the build commit
- **THEN** the station ends `branch-conflict`
