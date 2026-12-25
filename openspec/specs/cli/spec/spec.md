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

### Requirement: Request a final EGM review

`loopfab spec <issue>` SHALL accept a valueless `--review` switch to request the full upstream EGM review after drafting and offline validation. The switch SHALL NOT change the brainstorming workflow. The command SHALL preserve the recorded selection on resume and SHALL reject an attempt to add final review to an existing run that did not request it before starting any VM or changing the record.

#### Scenario: Start without final review

- **WHEN** the user starts a spec run without `--review`
- **THEN** the Elephant decides whether to brainstorm from the issue and repository evidence, and no separate post-draft review runs

#### Scenario: Request final review

- **WHEN** the user starts a spec run with `--review`
- **THEN** the station runs the five-stage final review on the validated draft before publication

#### Scenario: Resume a run with final review

- **GIVEN** a run with final review selected is paused
- **WHEN** the user reruns the command without the switch
- **THEN** the station preserves the selection and any printed rerun instructions use the bare `--review` switch

#### Scenario: Obsolete flag value

- **WHEN** the user invokes the command with `--review full` or `--review default` as a flag with a value
- **THEN** the CLI does not accept it as review selection

### Requirement: Explain a failed final review

When a spec run ends `review-failed`, the command SHALL print the reason and every blocker and major finding left on the current candidate, with its reviewers, location, message and any scope question.

#### Scenario: Repairs exhausted

- **WHEN** final review still finds a major issue after the last repair
- **THEN** the command prints `review-failed: repairs-exhausted`, lists the finding, and exits 4

### Requirement: Refuse a spec run without an OpenSpec project

A new `loopfab spec` run, and a new run of a workflow with a spec step, SHALL exit 2 before any VM starts and before any run is recorded when the base commit has no OpenSpec project, and SHALL tell the user to run `openspec init` and commit `openspec/`. A project is an OpenSpec config file, `openspec/project.md`, or a file under `openspec/specs/` or `openspec/changes/`. Workflows without a spec step SHALL NOT need one.

#### Scenario: Repository without openspec

- **GIVEN** a base commit without an `openspec/` folder
- **WHEN** the user runs `loopfab spec add-login.md`
- **THEN** the command exits 2 naming `openspec init`, and no VM starts

#### Scenario: Feature workflow without openspec

- **GIVEN** the same base commit
- **WHEN** the user runs `loopfab run feature add-login.md`
- **THEN** the command exits 2 naming `openspec init`, and `refs/loopfab/runs/workflow/add-login` does not exist

#### Scenario: Fix workflow without openspec

- **GIVEN** the same base commit
- **WHEN** the user runs `loopfab run fix add-login.md`
- **THEN** the run starts its build step
