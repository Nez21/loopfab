## ADDED Requirements

### Requirement: Keep file edits in transcripts

A transcript SHALL hold each finished file edit of its turn in order with the messages and commands: the paths, whether each file was added, updated or deleted, and whether the edit was applied. Paths SHALL be redacted like other text. `loopfab transcript <id> <number>` SHALL print one line per file. File content SHALL NOT be stored with an edit.

#### Scenario: Edit after a test run

- **WHEN** an agent runs the tests and then updates `src/a.js`
- **THEN** the transcript holds the command first and the edit of `src/a.js` after it

#### Scenario: Transcript without edits

- **GIVEN** a transcript stored before edits were kept
- **WHEN** the user prints it
- **THEN** its prompt, messages and commands are shown as before
