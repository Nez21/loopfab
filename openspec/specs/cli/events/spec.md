# cli/events Specification

## Purpose

Show live agent activity and workflow progress so people can follow long runs and CI consumers can act on completed operations.

## Requirements

### Requirement: Stream run output in two modes

`loopfab spec`, `loopfab build`, `loopfab review` and `loopfab run` SHALL show events as operations happen, with readable human output by default. With `--json`, stdout SHALL contain only UTF-8 JSON Lines, with one event object per line. Output mode SHALL preserve exit codes and existing answer-file and resume behavior.

#### Scenario: A turn is still running

- **WHEN** a supported agent message, command start or command result arrives during a turn
- **THEN** the CLI emits the corresponding transcript event without waiting for the turn or stage to end
- **AND** the result carries the output and exit status reported by the provider, when available

#### Scenario: JSON output is piped to CI

- **WHEN** a supported command runs with `--json` and stdout is piped
- **THEN** each stdout line parses as one event object, including when text contains embedded newlines
- **AND** plain summaries, diagnostics and prompts stay off stdout

#### Scenario: Questions need answers

- **WHEN** a spec or workflow command needs answers and lacks an interactive terminal
- **THEN** the CLI reports the questions and the existing rerun instructions, saves the pause through the existing run state path, and uses the existing unanswered-questions exit code
- **AND** in JSON mode the questions and rerun instructions are available as event data

### Requirement: Correlate events with their source

Each JSON event SHALL include a schema version, event type, UTC timestamp and increasing sequence within the invocation. Events SHALL identify the stage and work item when known and include the workflow step, VM and turn identities where applicable. Human transcript output SHALL show the same applicable source labels.

#### Scenario: Parallel reviewers and repair turns

- **WHEN** two reviewer VMs emit events concurrently or another turn runs in the same VM
- **THEN** a consumer can distinguish the sources and match transcript items and start and end events to their turn

### Requirement: Report lifecycle milestones

The CLI SHALL emit stage, agent turn, check and review group start and end events, with the known outcome on end events. It SHALL emit events when questions are available, on successful publication, and when the command reaches a handled result.

#### Scenario: A check fails before a repair turn

- **WHEN** a turn finishes, a check fails and the stage starts a repair turn
- **THEN** the stream reports the first turn ending, the check starting and ending with a failure, and the repair turn starting
- **AND** publication is reported only after a branch update succeeds, with the branch and commit

#### Scenario: A turn is interrupted while the output stream is available

- **WHEN** Loopfab handles an interruption after starting a turn
- **THEN** the turn end identifies the interruption and does not report success

### Requirement: Identify saved run state

A successful run state save SHALL emit `run.state.saved` after the save commits. The event SHALL identify the saved run ref, revision and status, and include the checkpoint ref and commit when retained. A turn end SHALL identify the turn outcome independently of whether state was saved.

#### Scenario: CI observes a pause with a checkpoint

- **WHEN** Loopfab saves a paused run with a checkpoint
- **THEN** the event identifies the saved revision and checkpoint that CI can persist immediately without waiting for command exit

#### Scenario: A save fails

- **WHEN** a save loses a compare-and-swap or otherwise fails
- **THEN** no saved-state event is emitted for that attempt

### Requirement: Protect Loopfab-managed secrets

Loopfab SHALL protect values it holds as secrets before emitting any event in either mode. User-facing documentation SHALL explain that free-form agent text and command output are shown as produced apart from managed-secret protection and that repositories with files users cannot expose in CI logs should stay out of these runs.

#### Scenario: A secret appears in incoming event data

- **WHEN** a transcript item or lifecycle event includes a value held by Loopfab as a secret
- **THEN** neither renderer emits that value, including when the incoming record was split across transport chunks

#### Scenario: Generated envelope fields match a secret

- **WHEN** a managed secret equals part of a generated envelope value such as the timestamp
- **THEN** the CLI leaves `version`, `type`, `timestamp` and `sequence` as generated and protects only strings derived from run inputs, guest output and recorded state

#### Scenario: A generated outcome matches a secret

- **WHEN** a managed secret equals a value Loopfab generates, such as the outcome `published` or an exit code
- **THEN** that generated value is emitted unchanged

#### Scenario: Guest text looks like a GitHub workflow command

- **WHEN** a run under GitHub Actions writes guest-derived text that contains a line starting with `::`, in either mode and on either stream
- **THEN** the CLI writes it so the runner does not treat it as a workflow command, and JSON stdout stays valid JSON Lines

### Requirement: Write events with plain backpressure

The CLI SHALL write events in order with normal write backpressure, and SHALL NOT drop events or put a deadline on their delivery. A reader that stops reading but keeps the pipe open SHALL stall the command, as it would any command-line tool. Agent turn deadlines SHALL keep their existing meaning and SHALL NOT be started, paused or extended by output delivery. When the reader closes the pipe, the command SHALL end through its interruption path and run its cleanup.

#### Scenario: A slow reader keeps up

- **WHEN** a reader is slower than the agent but keeps reading
- **THEN** every supported transcript item and lifecycle event is delivered in order, and the final `command.ended` record follows them

#### Scenario: A reader stalls

- **WHEN** the stdout reader stops reading but keeps the pipe open
- **THEN** the command waits on the write without dropping events, and continues when the reader resumes

#### Scenario: The reader closes the pipe

- **WHEN** the stdout reader closes the pipe while the command runs
- **THEN** the command stops, runs its cleanup and exits with the interrupted exit code

### Requirement: Rerun instructions are exact

Human rerun instructions SHALL be POSIX `sh` commands that reproduce the original arguments, including `--json` and the flags needed to resume, with managed secrets protected in each argument before quoting. When an argument holds a control character, human output SHALL say that the command cannot be shown exactly and SHALL NOT print an altered command. JSON output SHALL carry the exact argument vector as `rerunArgs`.

#### Scenario: A paused JSON run is resumed

- **WHEN** a build, review, spec or workflow run started with `--json` pauses for quota or questions
- **THEN** the emitted rerun arguments include `--json` and the original resume flags
- **AND** a spec run that selected final review keeps `--review` in its rerun arguments, even when the current invocation omitted it

#### Scenario: A run pauses for new answers

- **WHEN** a run started with `--answers <file>` reaches another question round or approval gate
- **THEN** the rerun instructions name a new answers file placeholder instead of the previous file, in both human output and JSON

#### Scenario: A stage fails

- **WHEN** a command ends with a stage failure that can be retried
- **THEN** its `command.ended` record carries the retry argument vector as `rerunArgs`

#### Scenario: An argument holds a tab

- **WHEN** a rerun argument contains a tab
- **THEN** human output does not print a rerun command and JSON output carries the exact argument
