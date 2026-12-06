# Spec Delta

## ADDED Requirements

### Requirement: Draft a spec for one work item

The spec station SHALL run the agent in a VM on a clone of the base, with the prompt from `Spec.draft` and the questions protocol, and capture the workspace as a candidate after the turn. Only the draft directory named by `Spec.draft` SHALL be taken from the candidate.

#### Scenario: The agent writes a draft

- **WHEN** the agent writes files in the draft directory and elsewhere
- **THEN** the checked tree is the base tree with only the draft directory replaced

#### Scenario: Nothing drafted

- **WHEN** the turn leaves the draft directory as it is in the base
- **THEN** the outcome is `no-changes`

#### Scenario: Not a regular file

- **WHEN** the draft directory holds a symlink or a submodule
- **THEN** the outcome is `invalid-candidate`

### Requirement: Interview the user through questions

The agent MAY ask the user questions by writing `/tmp/loopfab-questions.json` with 1 to 10 questions, each with a `question` and an optional `context` and `options`, and ending the turn. The station SHALL pause the run with the questions, keeping the workspace and agent session, and SHALL resume the same session with the answers when called with them. The number of question rounds SHALL be limited by `maxQuestionRounds`.

#### Scenario: The agent asks

- **WHEN** a turn ends with a valid questions file
- **THEN** the run is saved `paused` with the questions and the outcome is `questions`

#### Scenario: The user answers

- **WHEN** the station is called with answers while questions are pending
- **THEN** it restores the workspace and session, sends the answers, and records the round

#### Scenario: No answers yet

- **WHEN** the station is called without answers while questions are pending
- **THEN** it returns the pending questions without creating a VM

#### Scenario: Answers without questions

- **WHEN** answers are given but no questions are pending
- **THEN** the station fails in phase `input`

#### Scenario: Malformed questions

- **WHEN** the questions file does not decode, and still does not after one correction turn
- **THEN** the outcome is `agent-error` with reason `protocol`

#### Scenario: No rounds left

- **WHEN** no question rounds remain
- **THEN** the prompt tells the agent to decide open points itself and a questions file is ignored

### Requirement: Check and repair the draft

The station SHALL run `Spec.check` in a fresh offline VM on the checked tree and read the problems with `Spec.problems`. While problems remain and repairs are left, it SHALL send `Spec.repairPrompt` to the same session and check again.

#### Scenario: Repaired draft

- **WHEN** the first check lists problems and the repaired draft has none
- **THEN** the draft is published and both checks are recorded with their problems

#### Scenario: Repairs exhausted

- **WHEN** problems remain after the last repair
- **THEN** the outcome is `check-failed` with the problems

### Requirement: Publish the spec draft

A draft without problems SHALL be published as one host-authored commit on `loopfab/spec/<id>`, whose parent is the base. An existing branch SHALL end the run as `branch-conflict`.

#### Scenario: Published

- **WHEN** the check finds no problems
- **THEN** `loopfab/spec/<id>` points at a commit whose only change from the base is the draft directory

### Requirement: Record and resume spec runs

The station SHALL record its progress through the `RunState` port like the build station, including the problems of each check, pending questions and the answered rounds, and SHALL continue a paused or running record from its checkpoint and session. A finished run, a different base or a changed work item SHALL fail in phase `input`.

#### Scenario: Paused on quota

- **WHEN** a turn ends with quota
- **THEN** the run is saved `paused` and a later call resumes it
