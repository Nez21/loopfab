# cli/transcripts Specification

## Purpose

Record the transcript of every agent turn a command runs, without secrets that loopfab holds, and let the user read it later.

## Requirements

### Requirement: Record every agent turn

The CLI SHALL store one transcript for each agent turn when the turn ends, including turns that fail, hit quota or are interrupted. It SHALL hold the command, workflow, base commit, stage, step, turn label and model when known, the start time, `durationMs`, outcome, the prompt, and the agent's messages, commands, command output and exit codes in order.

#### Scenario: Repaired build

- **WHEN** a build runs a turn, a failing check and a repair turn
- **THEN** two transcripts are stored, and the prompt of the second holds the failure it was asked to repair

#### Scenario: Interrupted turn

- **WHEN** the user interrupts a build during its turn
- **THEN** the transcript holds what the agent did until then, with outcome `interrupted`

#### Scenario: loopfab stops later

- **GIVEN** a workflow whose build turn has ended
- **WHEN** the loopfab process is killed during the review
- **THEN** the transcript of the build turn can still be read

### Requirement: Redact secrets in transcripts

The CLI SHALL replace every value it holds as a secret before a transcript is stored, in the prompt, messages, commands and output, as it does for printed events.

#### Scenario: Key in command output

- **WHEN** a command prints a value that contains the API key
- **THEN** the stored transcript has `[redacted]` in its place

### Requirement: Limit the size of transcripts

Command output over 32 KiB SHALL be stored as its first and last 16 KiB with the number of omitted bytes between them. When the items of a turn reach 2 MiB, later items SHALL be left out and the transcript SHALL state how many. The prompt SHALL be kept whole.

#### Scenario: Long test output

- **WHEN** a command prints 100 KiB
- **THEN** the transcript holds the first and last 16 KiB and the number of bytes left out

### Requirement: Keep prompts out of the event stream

Prompts SHALL be stored only in transcripts. Neither human output nor `--json` output SHALL show them, and telemetry entries SHALL NOT change.

#### Scenario: JSON output

- **WHEN** a build runs with `--json`
- **THEN** its `turn.started` event has no prompt

### Requirement: Turn transcripts off

With `transcripts: false` in the config at the base commit, the CLI SHALL store no transcript. The default SHALL be `true`.

#### Scenario: Turned off

- **WHEN** a build runs with `transcripts: false`
- **THEN** `refs/loopfab/transcripts/<id>` is not created and the build ends as usual

### Requirement: Keep the command result when a transcript fails

A transcript that cannot be stored SHALL print one warning on stderr for the command and SHALL NOT change its exit code or stdout.

#### Scenario: Ref cannot be written

- **GIVEN** the transcript ref cannot be updated
- **WHEN** a build with two turns publishes
- **THEN** stderr has one warning and the command exits 0

### Requirement: Show transcripts

`loopfab transcript <id>` SHALL list the kept turns with their number, start time, stage, step, label, model, outcome and duration. `loopfab transcript <id> <number>` SHALL print the prompt, messages, commands and output of that turn with control characters escaped, and `--json` SHALL print the stored JSON Lines. An ID without transcripts or an unknown number SHALL exit 1. `--json` without a number SHALL exit 2.

#### Scenario: Read one turn

- **GIVEN** a work item with three kept turns
- **WHEN** the user runs `loopfab transcript fix-widget 2`
- **THEN** the output shows the prompt and activity of the second turn only

#### Scenario: No transcripts

- **WHEN** the user runs `loopfab transcript missing`
- **THEN** the command prints `no transcripts recorded for missing` and exits 1

### Requirement: Keep file edits in transcripts

A transcript SHALL hold each finished file edit of its turn in order with the messages and commands: the paths, whether each file was added, updated or deleted, and whether the edit was applied. Paths SHALL be redacted like other text. `loopfab transcript <id> <number>` SHALL print one line per file. File content SHALL NOT be stored with an edit.

#### Scenario: Edit after a test run

- **WHEN** an agent runs the tests and then updates `src/a.js`
- **THEN** the transcript holds the command first and the edit of `src/a.js` after it

#### Scenario: Transcript without edits

- **GIVEN** a transcript stored before edits were kept
- **WHEN** the user prints it
- **THEN** its prompt, messages and commands are shown as before
