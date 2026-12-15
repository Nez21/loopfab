## MODIFIED Requirements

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
