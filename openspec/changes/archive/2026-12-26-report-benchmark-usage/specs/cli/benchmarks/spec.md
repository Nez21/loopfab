# Spec Delta

## ADDED Requirements

### Requirement: Show usage while a trial runs

After each step of a trial, judges included, the CLI SHALL print the step's outcome, time, tokens and cached tokens, and the tokens used by the command against its limit. A step whose turns reported no usage SHALL show `tokens ?`. Each stored result SHALL hold the outcome, time, turns, tokens and cached tokens of every step in the order they ran.

#### Scenario: Costly build

- **GIVEN** a limit of 4,000,000 tokens
- **WHEN** the build of the first trial ends after 2,100,000 tokens, 1,900,000 of them cached
- **THEN** the line of the build shows both numbers and `2,100,000 of 4,000,000`

#### Scenario: Step that runs twice

- **WHEN** a trial reviews, repairs and reviews again
- **THEN** its result holds two entries for the review step, each with its own usage

### Requirement: Keep unfinished trials

A trial that the limit, quota or a failure cuts short after an agent turn ended SHALL be stored as unfinished with its reason and its usage per step, and its transcripts and last build SHALL be kept like those of a finished trial. An unfinished trial SHALL NOT count as a trial, as solved or in any mean. The comparison SHALL list the unfinished trials of the current version with trial ID, task, configuration, reason and tokens.

#### Scenario: Limit reached during a repair

- **WHEN** the limit stops the only trial of a suite during its repair
- **THEN** the comparison shows no results and lists the trial with its tokens
- **AND** `loopfab transcript <trial>` lists the turns that ended

#### Scenario: Unfinished trial is run again

- **GIVEN** an unfinished trial
- **WHEN** a later command finishes that trial
- **THEN** the configuration has one finished trial, and its means use only that one

### Requirement: Start no trial that cannot fit the limit

The CLI SHALL NOT start a trial when an attempt at the same task, configuration and version that the limit cut short used at least as many tokens as are left. For the first trial of a command it SHALL exit 2 before any VM starts and name the trial, its tokens and the limit; `--plan` SHALL print the same as a warning. For a later trial it SHALL stop as at the limit.

#### Scenario: Same limit again

- **GIVEN** a trial that was cut short after 4,506,623 tokens
- **WHEN** the user runs the suite again with a limit of 4,000,000
- **THEN** the command exits 2, names the trial and both numbers, and no agent turn runs

#### Scenario: Higher limit

- **GIVEN** the same unfinished trial
- **WHEN** the user passes `--max-tokens 12000000`
- **THEN** the trial starts

### Requirement: Say how to go on after the limit

When the limit ends a command, the last line SHALL say to raise the limit when the unfinished trial alone used it up, and otherwise to run the same command again.

#### Scenario: One trial uses the whole limit

- **WHEN** the first trial of a command reaches the limit
- **THEN** the last line tells the user to raise `maxTokens` or pass `--max-tokens`

## MODIFIED Requirements

### Requirement: Stop at the token limit

The CLI SHALL count the input and output tokens of all agent turns of the command, judges included. When the count reaches `maxTokens`, or `--max-tokens`, it SHALL start no further turn, leave the running trial unfinished, print the comparison so far and exit 3. A turn that succeeds or times out without reporting usage SHALL end the command the same way, because the limit cannot be kept.

#### Scenario: Limit reached during a review

- **GIVEN** three finished trials
- **WHEN** a review turn of the fourth trial passes the limit
- **THEN** no further turn starts, three trials are kept as finished and the command exits 3

### Requirement: Continue a benchmark

Trials SHALL run one after another, one round over all tasks and configurations before the next. Each result SHALL be stored when its trial ends. A later call SHALL run only trials that are missing for the current version of the task, the configuration and the scorers. A trial that ends on quota or an infrastructure failure SHALL stay missing; quota SHALL end the command with exit 3, and a failure SHALL let the next trial run and end the command with exit 1.

#### Scenario: Run again after the limit

- **GIVEN** a suite of 12 trials of which 5 are finished
- **WHEN** the user runs it again
- **THEN** 7 trials run

#### Scenario: One task was edited

- **GIVEN** a finished suite
- **WHEN** one task is changed, committed and the suite runs again
- **THEN** only the trials of that task run, and the comparison leaves out its old results
