# cli/spec Specification

## Purpose

Let a user draft a spec change from an issue file with `loopfab spec`, answering the agent's questions in the terminal or from a file, and publish the checked and reviewed draft on its own branch.

## Requirements

### Requirement: Draft a spec from an issue file

`loopfab spec <issue>` SHALL run the spec station with the OpenSpec adapter, applying the same host, repository, base, resume and agent VM rules as `loopfab build`, with the branch `loopfab/spec/<id>` and the run ref `refs/loopfab/runs/spec/<id>`. It SHALL accept `--max-repairs` (default 2), `--max-question-rounds` (default 3) and `--check-timeout` in seconds (default 300), and the check image SHALL default to the agent image.

#### Scenario: Published spec

- **WHEN** the spec station publishes `loopfab/spec/add-login`
- **THEN** the command exits 0 and prints the branch and commit

#### Scenario: Build branch does not block a spec

- **GIVEN** `loopfab/build/add-login` exists
- **WHEN** the user runs `loopfab spec add-login.md`
- **THEN** the command does not refuse because of that branch

### Requirement: Answer the agent's questions

When the station ends with questions and stdin and stdout are terminals, the command SHALL ask each question with its context and options, then continue the run in the same process with the replies as numbered question and answer pairs. Otherwise it SHALL print the questions numbered from 1 with their context and options, the rerun command with `--answers <file>`, and exit 5. `--answers <file>` SHALL pass the file's text to the station as the answers to the pending questions.

#### Scenario: Questions without a terminal

- **GIVEN** stdin is not a terminal
- **WHEN** the agent asks two questions
- **THEN** the command prints both questions and the `--answers` rerun, and exits 5

#### Scenario: Answers from a file

- **GIVEN** a run paused with questions
- **WHEN** the user runs `loopfab spec issue.md --answers answers.md`
- **THEN** the station receives the text of `answers.md` as the answers

#### Scenario: Questions in a terminal

- **GIVEN** stdin and stdout are terminals
- **WHEN** the agent asks a question and the user replies
- **THEN** the run continues with the reply without the command exiting

### Requirement: Report every spec run

A spec run that reaches the station SHALL print a one-line summary and how to show the run with `loopfab status`, and exit 0 when published, 1 for a stage failure, 3 on quota, 5 for unanswered questions and 4 for any other outcome. A check failure SHALL print the problems the framework reported.

#### Scenario: Check failed

- **WHEN** the draft still has problems after the last repair
- **THEN** the command exits 4 and prints each problem
