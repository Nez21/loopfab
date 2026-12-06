# Spec Delta

## REMOVED Requirements

### Requirement: Interview the user through questions

**Reason**: The questions protocol moved to the shared `stations/interview` capability.

**Migration**: The spec station keeps the behaviour through "Interview the user before drafting".

## ADDED Requirements

### Requirement: Interview the user before drafting

The spec station SHALL interview the user through the shared agent interview, with at most `maxQuestionRounds` rounds, telling the agent to ask before it drafts when the issue leaves scope, behaviour or naming open, and to record each assumption in the spec when no rounds remain. Questions SHALL pause the run, keeping the workspace and agent session, with outcome `questions`.

#### Scenario: The agent asks

- **WHEN** a turn ends with a valid questions file
- **THEN** the run is saved `paused` with the questions and the outcome is `questions`

#### Scenario: The user answers

- **WHEN** the station is called with answers while questions are pending
- **THEN** it restores the workspace and session, sends the answers, and records the round

## MODIFIED Requirements

### Requirement: Record and resume spec runs

The station SHALL record its progress through the `RunState` port like the build station, including the problems of each check, and the interview in `interview.json`, and SHALL continue a paused or running record from its checkpoint and session. A finished run, a different base or a changed work item SHALL fail in phase `input`.

#### Scenario: Paused on quota

- **WHEN** a turn ends with quota
- **THEN** the run is saved `paused` and a later call resumes it
