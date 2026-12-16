# cli/build Specification

## Purpose

Let a user run the build stage on an issue file from their own repository with `loopfab build`, refusing hosts and repositories it cannot support and recording every run that reaches the build.

## Requirements

### Requirement: Refuse a run the host or repository cannot support

`loopfab build <issue>` SHALL check the host and repository before it creates any VM or calls the model, and refuse with exit code 2 and a reason when a check fails. The checks cover: a Git repository, a base commit without submodules, no existing `loopfab/build/<id>` branch, a Git identity, the API key variable, an HTTPS base URL, and microVM support. A new run SHALL also need a worktree clean apart from the issue file, and uses `HEAD` as its base.

#### Scenario: Dirty worktree

- **GIVEN** a repository with an uncommitted change to a tracked file and no recorded run
- **WHEN** the user runs `loopfab build issue.md`
- **THEN** the command exits 2, names the dirty worktree and creates no VM

#### Scenario: Untracked issue file

- **GIVEN** a clean repository and an untracked `issue.md` at its root
- **WHEN** the user runs `loopfab build issue.md`
- **THEN** the command does not refuse because of `issue.md`

#### Scenario: Branch already exists

- **GIVEN** `loopfab/build/fix-widget` exists and the issue's ID is `fix-widget`
- **WHEN** the user runs the command
- **THEN** the command exits 2 before the agent runs

### Requirement: Run one build turn from an issue file

The command SHALL decode the issue with only its file name, use `HEAD` as the base and the Git identity as the commit author, and run one build. The agent VM SHALL allow only the base URL's host and port, bind the API key to that host, and use `--dns`, or else `LOOPFAB_DNS`, as its resolver when either is set, with rebind protection off only when `--dns-allow-private` is given or `LOOPFAB_DNS_ALLOW_PRIVATE` is `true`. The check image SHALL default to the agent image.

#### Scenario: Issue in a subfolder

- **GIVEN** `issues/fix-widget.md` with no frontmatter ID
- **WHEN** the user runs `loopfab build issues/fix-widget.md`
- **THEN** the work item ID is `fix-widget`

#### Scenario: API key reaches only the API host

- **WHEN** the command builds the agent VM for `https://api.example/v1`
- **THEN** the VM allows only `api.example:443` and binds the key to `api.example`

#### Scenario: Resolver from the environment

- **GIVEN** `LOOPFAB_DNS=100.100.100.100` and `LOOPFAB_DNS_ALLOW_PRIVATE=true`
- **WHEN** the user runs the command without `--dns`
- **THEN** the agent VM resolves names through `100.100.100.100` with rebind protection off

#### Scenario: Flag wins over the environment

- **GIVEN** `LOOPFAB_DNS=100.100.100.100`
- **WHEN** the user passes `--dns 10.0.0.53`
- **THEN** the agent VM resolves names through `10.0.0.53`

### Requirement: Report every run that reaches the build

A run that reaches the build SHALL print a one-line summary and how to show the run with `loopfab status`, and exit 0 when published, 3 on quota, 4 for any other outcome and 1 for a stage failure. A stage failure SHALL print its phase, operation, exit code and detail to stderr and say that rerunning continues the run. Check output is kept in the run record, not in a report folder.

#### Scenario: Published

- **WHEN** the build publishes `loopfab/build/fix-widget`
- **THEN** the command exits 0 and prints the branch and commit

#### Scenario: Quota

- **WHEN** the agent turn ends with quota
- **THEN** the command exits 3 and says the run is paused and a rerun continues it

#### Scenario: Build failure

- **WHEN** the build fails with `StageFailure`
- **THEN** the command exits 1 and prints its phase, operation, exit code and detail

### Requirement: Limit and report repairs

`loopfab build` SHALL accept `--max-repairs <n>`, a non-negative integer defaulting to 2, and pass it to the build. Checks in the run record SHALL be numbered from 1, and the summary SHALL name the number of repairs when any ran.

#### Scenario: Published after one repair

- **WHEN** the first check fails and the second passes
- **THEN** the command exits 0, the summary mentions one repair, and the run record holds `checks/1.*` and `checks/2.*`

### Requirement: Continue or refuse recorded runs

When `refs/loopfab/runs/build/<id>` holds a `paused` or `running` run, `loopfab build` SHALL continue it from its recorded base without the clean-worktree check. It SHALL refuse with exit code 2 when the run is `finished`, naming its outcome and how to start over, or when the issue body differs from the recorded one.

#### Scenario: Continue after quota

- **GIVEN** a run paused on quota and a worktree with new uncommitted changes
- **WHEN** the user reruns `loopfab build issue.md`
- **THEN** the run continues from its recorded base

#### Scenario: Finished run

- **GIVEN** a finished run for the issue's ID
- **WHEN** the user reruns the command
- **THEN** the command exits 2 and names the recorded outcome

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

### Requirement: Show changed tests and kept candidates

`loopfab build` and `loopfab status` SHALL list the existing tests the build changed, and for every outcome except `published` SHALL print the ref of the last kept candidate.

#### Scenario: Changed test published

- **WHEN** a build publishes a candidate that modified an existing test
- **THEN** the output lists that test under changed existing tests

#### Scenario: Check failed

- **WHEN** a build ends `check-failed`
- **THEN** the output prints `candidate: refs/loopfab/candidates/build/<id>/<commit>`

### Requirement: Build again from feedback

`loopfab build <issue|change> --feedback <file>` SHALL run a new build round on the head of the published `loopfab/build/<id>`, with the feedback text appended to the prompt, and SHALL move that branch forward when the round publishes. Each round SHALL be recorded under `refs/loopfab/runs/build-feedback-<n>/<id>`; rerunning continues the last round while it is unfinished and otherwise starts the next one.

#### Scenario: First feedback round

- **WHEN** `loopfab/build/fix-widget` exists and the user runs `loopfab build issues/fix-widget.md --feedback review.txt`
- **THEN** the agent gets the issue followed by `Address this feedback on the current build:` and the file's text, the build bases on the branch head, and a published round moves `loopfab/build/fix-widget` to a commit whose parent is that head

#### Scenario: Next round after a finished one

- **WHEN** feedback round 1 is finished and the user runs `--feedback` again
- **THEN** round 2 starts on the current branch head

#### Scenario: Continue an unfinished round

- **WHEN** round 1 paused on quota and the user reruns with the same feedback file
- **THEN** round 1 continues from its recorded base

#### Scenario: Refused feedback runs

- **WHEN** the branch `loopfab/build/<id>` does not exist, the feedback file is blank or larger than 64 KiB, or an unfinished round was started with different feedback
- **THEN** the command exits 2 before any VM starts

### Requirement: Show changed dependency files

`loopfab build` SHALL print the changed dependency files of a published build, and `loopfab status <id>` SHALL show them for a build run. It SHALL NOT wait for approval.

#### Scenario: Build adds a library

- **WHEN** a build publishes a candidate that changed `pnpm-lock.yaml`
- **THEN** the command prints `pnpm-lock.yaml` under changed dependency files and exits as for any published build

### Requirement: Explain a network failure

When a build ends as `agent-error` with reason `network`, the outcome line SHALL say that the agent VM could not reach the model endpoint and that a private endpoint needs `--dns` or `LOOPFAB_DNS`.

#### Scenario: Endpoint unreachable

- **WHEN** a build ends as `agent-error` with reason `network`
- **THEN** the outcome line reads `agent-error: network (the agent VM could not reach the model endpoint; a private endpoint needs --dns or LOOPFAB_DNS)`
