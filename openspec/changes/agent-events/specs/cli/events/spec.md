# CLI events

## Purpose

Show live agent activity and workflow progress so people can follow long runs and CI consumers can act on completed operations.

## ADDED Requirements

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

### Requirement: Bound delivery to a slow consumer

While an operation runs, the CLI SHALL deliver events in order with write backpressure and SHALL NOT drop them. Time an agent turn spends waiting on event delivery SHALL count toward that turn's execution deadline.

#### Scenario: A reader stalls during a turn

- **WHEN** the stdout reader stops reading but keeps the pipe open while an agent turn runs
- **THEN** the turn ends as `timeout` when its execution deadline passes, and no transcript item is dropped before that

#### Scenario: A slow reader keeps up

- **WHEN** a reader is slower than the agent but drains each write before the turn's deadline
- **THEN** every supported transcript item and lifecycle event is delivered in order, and the final `command.ended` record follows them

### Requirement: Bound output at shutdown

Once the command is shutting down, the CLI SHALL give pending writes and the final `command.ended` record a fixed deadline of 5 seconds. It SHALL then drop what remains, write one warning with the number of dropped records to the other output stream when that stream is writable, and exit with the handled exit code.

#### Scenario: A stalled reader at shutdown

- **WHEN** the stdout reader still is not reading after the operation ended
- **THEN** the command exits within the shutdown deadline with its handled exit code and warns how many records were dropped

#### Scenario: One output stream stalls at shutdown

- **WHEN** a pending write on one stream does not complete within the shutdown deadline
- **THEN** only that stream's pending records are dropped, and the warning goes to the other stream

### Requirement: Rerun instructions are exact

Human rerun instructions SHALL be POSIX `sh` commands that reproduce the original arguments, including `--json` and the flags needed to resume, with managed secrets protected in each argument before quoting. When an argument holds a control character, human output SHALL say that the command cannot be shown exactly and SHALL NOT print an altered command. JSON output SHALL carry the exact argument vector as `rerunArgs`.

#### Scenario: A paused JSON run is resumed

- **WHEN** a build, review, spec or workflow run started with `--json` pauses for quota or questions
- **THEN** the emitted rerun arguments include `--json` and the original resume flags

#### Scenario: An argument holds a tab

- **WHEN** a rerun argument contains a tab
- **THEN** human output does not print a rerun command and JSON output carries the exact argument
