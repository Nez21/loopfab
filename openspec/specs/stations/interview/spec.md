# stations/interview Specification

## Purpose

Let any station's agent pause a run to ask the user questions through a file, and resume the same session once the user answers, within a bounded number of rounds.

## Requirements

### Requirement: Agents ask questions through a file

A station that interviews SHALL let the agent ask the user questions by writing `/tmp/loopfab-questions.json` as `{"questions":[...]}` with 1 to 10 entries, each a non-empty `question` with an optional `context` and 2 to 6 `options`, and ending the turn. The station SHALL delete the file before each turn and tell the agent how many rounds remain, using its own guidance on when to ask.

#### Scenario: The agent asks

- **WHEN** a turn ends with a valid questions file and rounds remain
- **THEN** the station gets the questions and pauses the run with them

#### Scenario: Malformed questions

- **WHEN** the questions file does not decode
- **THEN** the agent gets one correction turn, and if the file still does not decode the outcome is `agent-error` with reason `protocol`

#### Scenario: No rounds left

- **WHEN** no question rounds remain
- **THEN** the prompt tells the agent to proceed with the station's guidance and a questions file is ignored

### Requirement: Answer pending questions

A paused interview SHALL continue only with answers. Answers SHALL be non-empty text of at most 64 KiB, and each answered round SHALL be recorded with its questions in `interview.json` of the run record.

#### Scenario: The user answers

- **WHEN** the station is called with answers while questions are pending
- **THEN** it records the round and sends the agent the questions and answers in the same session

#### Scenario: No answers yet

- **WHEN** the station is called without answers while questions are pending
- **THEN** it returns the pending questions without creating a VM

#### Scenario: Answers without questions

- **WHEN** answers are given but no questions are pending
- **THEN** the station fails in phase `input`
