# Spec Delta

## MODIFIED Requirements

### Requirement: Refuse a run the host or repository cannot support

`loopfab run <issue>` SHALL check the host and repository before it creates any VM or calls the model, and refuse with exit code 2 and a reason when a check fails. The checks cover: a Git repository, a base commit without submodules, no existing `loopfab/<id>` branch, a Git identity, the API key variable, an HTTPS base URL, and microVM support. A new run SHALL also need a worktree clean apart from the issue file, and uses `HEAD` as its base.

#### Scenario: Dirty worktree

- **GIVEN** a repository with an uncommitted change to a tracked file and no recorded run
- **WHEN** the user runs `loopfab run issue.md`
- **THEN** the command exits 2, names the dirty worktree and creates no VM

#### Scenario: Untracked issue file

- **GIVEN** a clean repository and an untracked `issue.md` at its root
- **WHEN** the user runs `loopfab run issue.md`
- **THEN** the command does not refuse because of `issue.md`

#### Scenario: Branch already exists

- **GIVEN** `loopfab/fix-widget` exists and the issue's ID is `fix-widget`
- **WHEN** the user runs the command
- **THEN** the command exits 2 before the agent runs

### Requirement: Report every run that reaches the build

A run that reaches the build SHALL print a one-line summary and how to show the run with `loopfab status`, and exit 0 when published, 3 on quota, 4 for any other outcome and 1 for a build failure. A build failure SHALL print its phase, operation, exit code and detail to stderr and say that rerunning continues the run. Check output is kept in the run record, not in a report folder.

#### Scenario: Published

- **WHEN** the build publishes `loopfab/fix-widget`
- **THEN** the command exits 0 and prints the branch and commit

#### Scenario: Quota

- **WHEN** the agent turn ends with quota
- **THEN** the command exits 3 and says the run is paused and a rerun continues it

#### Scenario: Build failure

- **WHEN** the build fails with `BuildFailure`
- **THEN** the command exits 1 and prints its phase, operation, exit code and detail

## ADDED Requirements

### Requirement: Continue or refuse recorded runs

When `refs/loopfab/runs/<id>` holds a `paused` or `running` run, `loopfab run` SHALL continue it from its recorded base without the clean-worktree check. It SHALL refuse with exit code 2 when the run is `finished`, naming its outcome and how to start over, or when the issue body differs from the recorded one.

#### Scenario: Continue after quota

- **GIVEN** a run paused on quota and a worktree with new uncommitted changes
- **WHEN** the user reruns `loopfab run issue.md`
- **THEN** the run continues from its recorded base

#### Scenario: Finished run

- **GIVEN** a finished run for the issue's ID
- **WHEN** the user reruns the command
- **THEN** the command exits 2 and names the recorded outcome
