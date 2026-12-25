# cli/benchmarks Specification

## Purpose

Compare configurations of loopfab on the same tasks by solved tasks, scores, tokens and time.

## Requirements

### Requirement: Declare a benchmark suite

A suite SHALL be `.loopfab/benchmarks/<suite>/suite.yaml` at the commit of `HEAD` with `workflow`, `configurations` (1 to 10 names, each with changes to the config), `trials` (1 to 20, default 1), `maxTokens` and optional `scorers`. Changes SHALL be merged into `.loopfab/config.yaml` key by key; a list or single value SHALL replace the old one. An empty configuration SHALL mean the config as it is.

#### Scenario: Compare two build models

- **GIVEN** configurations `current: {}` and `small: { build: { agent: { model: gpt-6-luna } } }`
- **WHEN** the suite runs
- **THEN** both use the same config except for the model of the build stage

### Requirement: Declare a benchmark task

A task SHALL be `tasks/<task>.md` in the suite folder: the body is the issue, and the frontmatter holds `base` (a full commit ID) and `check` with a `command` and optional `files` (`from`, a full commit ID, and `paths`, globs). A suite SHALL have 1 to 50 tasks.

#### Scenario: Task from a past fix

- **GIVEN** a task whose `base` is the parent of a fix and whose `files` name the tests of that fix
- **WHEN** a trial ends
- **THEN** those tests are added to the built commit and the check decides whether the task is solved

### Requirement: Refuse invalid suites before any cost

The CLI SHALL exit 2 before any VM starts when a suite or task is missing or invalid, a commit is missing, a name in `scorers` or `workflow` is unknown, `files.paths` matches nothing, or a configuration gives an invalid config. The message SHALL name the file, and the configuration when one is at fault. It SHALL also refuse `LOOPFAB_MODEL` and `LOOPFAB_AGENT_IMAGE`, because they would override every configuration.

#### Scenario: Misspelled key in a configuration

- **WHEN** configuration `small` sets `build.agnt`
- **THEN** the command exits 2 and names the suite file, `small` and the key

### Requirement: Prove that a check can tell

Before the first trial of a task the CLI SHALL run its check without an agent: at `base` with the added files it SHALL fail, and at `files.from`, when given, it SHALL pass. Otherwise the CLI SHALL exit 2 and name the task and what the check did.

#### Scenario: Check that always passes

- **WHEN** the check of a task passes at its base
- **THEN** the command exits 2 and no agent turn runs

### Requirement: Isolate trials

Each trial SHALL run in its own temporary repository that holds the task's base commit and its history. The `.loopfab/` folder of `HEAD` with the changes of the configuration SHALL replace the one of the base. Suites, scorers, the added files and later commits SHALL NOT be in that repository while an agent works. The branches, worktree and run records of the user's repository SHALL NOT change.

#### Scenario: Agent looks for the solution

- **WHEN** an agent lists the files, branches and history of its workspace
- **THEN** it finds neither the hidden tests, nor the commit they come from, nor the benchmark

### Requirement: Judge every trial the same way

A trial SHALL be solved when its workflow published a build and the check passes on the last built commit. A workflow that pauses for a question, an approval or a dependency SHALL be unsolved with that reason. The check and the scorers SHALL use the config of `HEAD` without the changes of the configuration.

#### Scenario: Configuration changes the shared model

- **GIVEN** a configuration that sets `agent.model`
- **WHEN** its trials are scored
- **THEN** the judge uses the model of the unchanged config

#### Scenario: Unpublished build

- **WHEN** the build of a trial ends `check-failed`
- **THEN** the trial is unsolved with that outcome, and it is neither checked nor scored

### Requirement: Stop at the token limit

The CLI SHALL count the input and output tokens of all agent turns of the command, judges included. When the count reaches `maxTokens`, or `--max-tokens`, it SHALL start no further turn, drop the unfinished trial, print the comparison so far and exit 3. A turn that succeeds or times out without reporting usage SHALL end the command the same way, because the limit cannot be kept.

#### Scenario: Limit reached during a review

- **GIVEN** three finished trials
- **WHEN** a review turn of the fourth trial passes the limit
- **THEN** no further turn starts, three trials are kept and the command exits 3

### Requirement: Continue a benchmark

Trials SHALL run one after another, one round over all tasks and configurations before the next. Each result SHALL be stored when its trial ends. A later call SHALL run only trials that are missing for the current version of the task, the configuration and the scorers. A trial that ends on quota or an infrastructure failure SHALL NOT be stored; quota SHALL end the command with exit 3, and a failure SHALL let the next trial run and end the command with exit 1.

#### Scenario: Run again after the limit

- **GIVEN** a suite of 12 trials of which 5 are stored
- **WHEN** the user runs it again
- **THEN** 7 trials run

#### Scenario: One task was edited

- **GIVEN** a finished suite
- **WHEN** one task is changed, committed and the suite runs again
- **THEN** only the trials of that task run, and the comparison leaves out its old results

### Requirement: Compare configurations

`loopfab bench <suite>` and `loopfab bench <suite> --report` SHALL print, per configuration, solved and finished trials, the mean of each scorer, and the mean tokens, cached tokens, turns and time of a trial without its judging; then the solved trials per task. `--report --json` SHALL print the stored entries. The comparison SHALL name configurations with missing trials and SHALL NOT declare a winner.

#### Scenario: Unequal number of trials

- **GIVEN** one configuration with 6 of 6 trials and one with 4 of 6
- **WHEN** the comparison is printed
- **THEN** it shows both counts and says that two trials are missing

### Requirement: Show the plan without cost

`loopfab bench <suite> --plan` SHALL print the stored and missing trials and the token limit after all refusal checks that need no VM, and SHALL NOT need an API key.

#### Scenario: Plan before the first run

- **WHEN** the user plans a suite of 3 tasks, 2 configurations and 2 trials
- **THEN** the output shows 12 missing trials and the limit, and no VM starts

### Requirement: Keep the work of a trial

The last built commit and the transcripts of a stored trial SHALL be kept under its trial ID, at `refs/loopfab/trials/<trial>` and as the transcripts of that ID. Each stored result SHALL name its trial ID.

#### Scenario: Look into a failed trial

- **WHEN** a trial is unsolved
- **THEN** `loopfab transcript <trial>` lists its turns, and `git show refs/loopfab/trials/<trial>` shows its build
