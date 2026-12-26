# sandbox/workspace Specification

## Purpose

Moves code into and out of a VM through git only: the VM clones a read-only copy of the host repo into its own working copy, and its result leaves as one commit in a single-ref bundle that the host can inspect before trusting. Stages whose result is only a folder skip the clone, or clone and throw the working copy away. Those use the folder export in `sandbox/output`.

## Requirements

### Requirement: Clone the source at a given commit

Inside a VM that has the host repo mounted read-only at `/source`, the sandbox SHALL create `/work` as a clone of `/source` with the given commit checked out on a detached HEAD, with no remotes left that point outside the VM and with git hooks disabled. When the image already has a non-empty `/work`, the sandbox SHALL fill it in place and keep files that are ignored at that commit, and SHALL overwrite every tracked file with its content at that commit.

#### Scenario: Clone at the base commit

- **GIVEN** a host repo whose default branch tip is commit `B`
- **WHEN** the workspace is cloned at `B`
- **THEN** `/work` has `B` checked out, its working tree matches `B`, and `/source` is unchanged

#### Scenario: Commit not in the source

- **WHEN** the workspace is cloned at a commit `/source` does not contain
- **THEN** the operation fails with a workspace error and `/work` is not left half-created

#### Scenario: Hooks never run

- **GIVEN** a source repo whose tracked files include a `.githooks/` folder and whose config sets `core.hooksPath`
- **WHEN** the workspace is cloned and later committed
- **THEN** no hook script runs

#### Scenario: Prepared workspace keeps ignored files

- **GIVEN** an image whose `/work` holds an installed `node_modules`, and a commit that ignores `node_modules`
- **WHEN** the workspace is cloned at that commit
- **THEN** `/work` has the commit checked out with no remote, and `node_modules` is unchanged

#### Scenario: Prepared workspace with a tracked file

- **GIVEN** an image whose `/work/package.json` differs from `package.json` at the commit
- **WHEN** the workspace is cloned at that commit
- **THEN** `/work/package.json` matches the commit

### Requirement: Commit the working copy

The sandbox SHALL stage every change in `/work`, including new, deleted and mode-changed files, and record it as one commit whose parent is the base commit, under a fixed author and committer identity and timestamp that the caller supplies, with hooks and signing disabled. It SHALL report the new commit id, or report "no changes" when the tree equals the base tree.

#### Scenario: Agent edited files

- **GIVEN** `/work` cloned at `B` where a file was edited, one added and one deleted
- **WHEN** the working copy is committed
- **THEN** there is one new commit with parent `B`, the caller's identity and timestamp, and a tree that includes all three changes

#### Scenario: Nothing changed

- **WHEN** the working copy is committed and its tree equals `B`'s tree
- **THEN** the result is "no changes" and no commit is created

#### Scenario: Agent moved HEAD

- **GIVEN** a process in the VM that checked out another branch or made its own commits in `/work`
- **WHEN** the working copy is committed
- **THEN** the new commit's parent is still `B`, and its tree is the working tree as it is now

### Requirement: Export as a single-ref bundle

The sandbox SHALL write the committed result as a git bundle at a path inside the VM that is not under any mount. The bundle SHALL contain exactly one ref, named by the caller, pointing at the new commit, with `B` as its prerequisite so it carries only new objects. The sandbox SHALL then copy the bundle to a host path the caller names, using the single-file export in `sandbox/output`, and return that host path and the commit id. The VM needs no writable mount.

#### Scenario: Bundle written

- **WHEN** a commit is exported with ref name `refs/loopfab/candidate` to a host path that does not exist
- **THEN** the host path holds one bundle file, `git bundle list-heads` on it shows only `refs/loopfab/candidate` at the new commit, and `git bundle verify` against a repo containing `B` succeeds

#### Scenario: Host path already exists

- **WHEN** an export names a host path that already exists
- **THEN** the operation fails with an export-rejected error, and the existing file is unchanged

### Requirement: Workspace steps fail as typed errors

Each workspace step SHALL fail with a workspace error that names the step (clone, commit or export), carries the git exit code and capped stderr, and never reports success when git exited non-zero.

#### Scenario: Git fails during commit

- **WHEN** git exits non-zero while committing
- **THEN** the step fails with a workspace error naming "commit", with git's exit code and stderr

### Requirement: Ignore the Git settings of the working copy

The sandbox SHALL commit and export with a Git folder it creates for that commit, and SHALL NOT read `/work/.git`. Settings, filters, attributes, exclude lists and objects that a process in the VM left in `/work/.git` SHALL have no effect. The `.gitignore` and `.gitattributes` files of the working tree SHALL still apply.

#### Scenario: Agent configures a filter

- **GIVEN** a process in the VM set a `clean` filter in `/work/.git/config` and assigned it to every file
- **WHEN** the working copy is committed
- **THEN** the filter command does not run and the commit holds the files as they are

#### Scenario: Agent hides a file

- **GIVEN** a new file listed in `/work/.git/info/exclude`
- **WHEN** the working copy is committed
- **THEN** the commit holds the file

#### Scenario: Agent removes the Git folder

- **GIVEN** a process in the VM deleted `/work/.git` and edited a file
- **WHEN** the working copy is committed and exported
- **THEN** the bundle holds one commit on the base with the edit

### Requirement: Limit the time to commit and export

Each Git command that commits or exports SHALL end after 10 minutes, and the operation SHALL then fail with a timeout error.

#### Scenario: Git hangs

- **WHEN** a Git command does not end while the working copy is committed
- **THEN** the operation fails with a timeout error after 10 minutes
