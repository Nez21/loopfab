# Spec Delta

## ADDED Requirements

### Requirement: Build a committed spec change

When `loopfab build` is given a directory, it SHALL treat it as a spec change: the run ID is the directory name, the directory SHALL equal the spec adapter's directory for that ID and exist in the base commit, the agent's first prompt is the adapter's implementation prompt, and the build keeps the directory fixed apart from the adapter's editable files. A directory that fails these checks SHALL be refused with exit code 2 before any VM starts.

#### Scenario: Merged OpenSpec change

- **GIVEN** `openspec/changes/add-farewell` committed at `HEAD`
- **WHEN** the user runs `loopfab build openspec/changes/add-farewell --check 'node --test'`
- **THEN** the build runs as `add-farewell` with the adapter's prompt and publishes `loopfab/build/add-farewell` when the check passes

#### Scenario: Uncommitted change folder

- **GIVEN** `openspec/changes/add-farewell` exists only in the worktree
- **WHEN** the user runs the command on it
- **THEN** the command exits 2 and says the folder is not in the base commit

#### Scenario: Folder the adapter does not own

- **WHEN** the user runs `loopfab build docs/add-farewell`
- **THEN** the command exits 2 and names the expected folder `openspec/changes/add-farewell`
