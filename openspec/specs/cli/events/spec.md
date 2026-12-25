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

Each JSON event SHALL include a schema version, event type, UTC timestamp and increasing sequence within the invocation. Events SHALL identify the stage and work item when known and include the workflow step, VM and turn identities where applicable. The human renderer SHALL use compact source prefixes in place of raw VM and turn identifiers.

#### Scenario: Parallel reviewers and repair turns

- **WHEN** two reviewers in VM `vm-a` and VM `vm-b` produce interleaved messages `alpha` and `beta` in turns `turn-a` and `turn-b`, with labels `review-g1-r1` and `review-g2-r1` in stage and step `review`
- **THEN** the human event text contains `[review review-g1-r1] > alpha` and `[review review-g2-r1] > beta`, without either raw VM or turn ID
- **AND** in JSON mode each corresponding `agent.message` record contains its original `vm`, `turn` and `turnLabel`

### Requirement: Report lifecycle milestones

The CLI SHALL emit stage, agent turn, check and review group start and end events, with the known outcome on end events. Each stage, turn, check and review group end event SHALL carry `durationMs`, the whole milliseconds since its start event, and a `turn.ended` event SHALL carry the turn's token `usage` when the agent reported one. It SHALL emit events when questions are available, on successful publication, and when the command reaches a handled result. The event `version` SHALL stay 1.

#### Scenario: A check fails before a repair turn

- **WHEN** a turn finishes, a check fails and the stage starts a repair turn
- **THEN** the stream reports the first turn ending, the check starting and ending with a failure, and the repair turn starting
- **AND** publication is reported only after a branch update succeeds, with the branch and commit

#### Scenario: A turn ends with usage

- **WHEN** a turn that started 4200 ms earlier succeeds and the agent reported usage
- **THEN** its `turn.ended` event in JSON mode carries `durationMs` 4200 and the usage counts

#### Scenario: A turn ends on quota

- **WHEN** a turn ends on quota
- **THEN** its `turn.ended` event carries `outcome` `quota` and `durationMs`, and no `usage`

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

### Requirement: Compact human event prefixes

Human output SHALL prepend `<work item>: ` once, on the first visible event with a work item. Brackets SHALL enclose the stage and distinct step joined by `/`, then any turn, group and reviewer separated by spaces. Omit absent fields and empty brackets. Number distinct turns from `t1` by first appearance within each step of each stage. A turn label SHALL replace the number and suppress group and reviewer IDs.

#### Scenario: A workflow enters a different step

- **WHEN** the first human event for `widget` is a stage start in stage and step `build`, and the workflow later starts stage `verify` in step `repair`
- **THEN** stdout contains `widget: [build] stage.started` and `[verify/repair] stage.started` as event lines, with only one `widget: ` event heading

#### Scenario: Turns interleave and numbering restarts in another step

- **WHEN** turns `a` and `b` first appear in that order in step `build` of stage `build`, turn `a` emits again, and turn `c` first appears in step `repair` of stage `build`
- **THEN** the respective bracketed prefixes are `[build t1]`, `[build t2]`, `[build t1]` and `[build/repair t1]`

#### Scenario: A source omits its stage

- **WHEN** a human event reports a stage start with only step `repair`, group `group-1` and reviewer `r1` as source labels
- **THEN** the event line is `[repair group-1 r1] stage.started`
- **AND** a subsequent message `hello` with an empty source is emitted as `> hello`

### Requirement: Render readable human event bodies

Human agent messages SHALL begin with `> ` and agent commands with `$ `. Command results SHALL append ` (exit <code>)` when a code is present. A single quoted script argument to `/bin/sh -lc` or `/bin/bash -lc` SHALL be displayed without the wrapper. Other visible events SHALL retain their type name. Continuation lines SHALL replace the first line's source prefix and its separator with spaces of equal display width.

#### Scenario: A message and two shell commands arrive

- **WHEN** stage `build`, turn `a`, emits the message `ready`, starts `/bin/sh -lc "echo ready"`, and reports completion of `/bin/bash -lc 'echo done'` with exit code 0
- **THEN** the event lines after the work item heading has already appeared are `[build t1] > ready`, `[build t1] $ echo ready` and `[build t1] $ echo done (exit 0)`

#### Scenario: A multiline message arrives

- **WHEN** turn `a` in stage `build` emits `first\nsecond` after its turn prefix has been established as `[build t1]` and the heading has appeared
- **THEN** stdout contains the lines `[build t1] > first` and `           second`, with eleven spaces before `second`

### Requirement: Limit human command result output

A human command result SHALL show at most five lines of captured output, excluding the command display. If more lines exist, the next continuation line SHALL contain `… <n> more lines` with the omitted count. Human event text SHALL receive managed-secret protection and control escaping before shortening and styling.

#### Scenario: A command returns seven lines

- **WHEN** an `agent.command.ended` event reports `make check`, exit code 1, and output `one\ntwo\nthree\nfour\nfive\nsix\nseven` in `[build t1]` after the heading has appeared
- **THEN** the human event starts with `[build t1] $ make check (exit 1)` and the continuation lines contain `one`, `two`, `three`, `four`, `five` and `… 2 more lines`, each preceded by eleven spaces
- **AND** in JSON mode the event's `data.output` contains all seven lines

#### Scenario: A displayed output line contains a secret and an escape character

- **WHEN** captured output contains a first line with the managed secret `test-key` followed by U+001B and `[2J`, plus five more output lines
- **THEN** the first human continuation contains the literal text `[redacted]\u{1b}[2J`, and the omission notice reads `… 1 more lines`

### Requirement: Color human events for the destination stream

Human event colors SHALL follow Node's `styleText` stream and environment policy. When enabled, the bracketed prefix SHALL be dim, agent message and command lines cyan, nonzero command exit suffixes red, and outcome values of `failed` or `refused` red. Every `stage.ended` outcome except `published`, `clean`, `passed`, `archived` and `skipped` SHALL be red.

#### Scenario: Color distinguishes transcript text and failures

- **WHEN** human stdout is a color-capable terminal with `NO_COLOR` and `FORCE_COLOR` unset and emits `[build t1] > ready`, `[build t1] $ make check (exit 1)`, and lifecycle outcomes `failed`, `refused`, `quota` at stage end and `published` at stage end
- **THEN** the prefixes use ANSI SGR 2, `> ready` and `$ make check` use SGR 36, and `(exit 1)`, `failed`, `refused` and `quota` use SGR 31
- **AND** the stage outcome `published` has no SGR 31 styling

#### Scenario: Node controls color on terminals and pipes

- **WHEN** an invocation writes the human event `[build] stage.started` to a pipe with both color variables unset, or to a color-capable terminal with `NO_COLOR=1` and `FORCE_COLOR` unset
- **THEN** that event contains no U+001B byte
- **AND** the same human event piped with `FORCE_COLOR=1` and `NO_COLOR=1` contains SGR 2 on `[build]`

### Requirement: Report file edits

The CLI SHALL emit `agent.files.changed` for each finished file edit of an agent, with `itemId`, `changes` (each a `path` and a `kind` of `add`, `update` or `delete`) and an `outcome` of `applied` or `failed`. Human output SHALL show one `~ <kind> <path>` line per file and append ` (failed)` to each line of an edit that was not applied.

#### Scenario: Two files in one edit

- **WHEN** an agent adds `/work/a.js` and updates `/work/b.js` in one edit
- **THEN** human output shows `~ add /work/a.js` and `~ update /work/b.js`
