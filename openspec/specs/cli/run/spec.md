# cli/run Specification

## Purpose

Let a user run the build stage on an issue file from their own repository, refusing hosts and repositories it cannot support and leaving a report of every run that reaches the build.

## Requirements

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

### Requirement: Run one build turn from an issue file

The command SHALL decode the issue with only its file name, use `HEAD` as the base and the Git identity as the commit author, and run one build. The agent VM SHALL allow only the base URL's host and port, bind the API key to that host, and use `--dns` as its resolver when given, with rebind protection off only when `--dns-allow-private` is given. The check image SHALL default to the agent image.

#### Scenario: Issue in a subfolder

- **GIVEN** `issues/fix-widget.md` with no frontmatter ID
- **WHEN** the user runs `loopfab run issues/fix-widget.md`
- **THEN** the work item ID is `fix-widget`

#### Scenario: API key reaches only the API host

- **WHEN** the command builds the agent VM for `https://api.example/v1`
- **THEN** the VM allows only `api.example:443` and binds the key to `api.example`

### Requirement: Report every run that reaches the build

A run that reaches the build SHALL print a one-line summary and how to show the run with `loopfab status`, and exit 0 when published, 3 on quota, 4 for any other outcome and 1 for a stage failure. A stage failure SHALL print its phase, operation, exit code and detail to stderr and say that rerunning continues the run. Check output is kept in the run record, not in a report folder.

#### Scenario: Published

- **WHEN** the build publishes `loopfab/fix-widget`
- **THEN** the command exits 0 and prints the branch and commit

#### Scenario: Quota

- **WHEN** the agent turn ends with quota
- **THEN** the command exits 3 and says the run is paused and a rerun continues it

#### Scenario: Build failure

- **WHEN** the build fails with `StageFailure`
- **THEN** the command exits 1 and prints its phase, operation, exit code and detail

### Requirement: Limit and report repairs

`loopfab run` SHALL accept `--max-repairs <n>`, a non-negative integer defaulting to 2, and pass it to the build. Checks in the report SHALL be numbered from 1, and the summary SHALL name the number of repairs when any ran.

#### Scenario: Published after one repair

- **WHEN** the first check fails and the second passes
- **THEN** the command exits 0, the summary mentions one repair, and the report holds `check-1.*` and `check-2.*`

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
