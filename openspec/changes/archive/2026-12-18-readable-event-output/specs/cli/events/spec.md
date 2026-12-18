# CLI event output

## MODIFIED Requirements

### Requirement: Correlate events with their source

Each JSON event SHALL include a schema version, event type, UTC timestamp and increasing sequence within the invocation. Events SHALL identify the stage and work item when known and include the workflow step, VM and turn identities where applicable. The human renderer SHALL use compact source prefixes in place of raw VM and turn identifiers.

#### Scenario: Parallel reviewers and repair turns

- **WHEN** two reviewers in VM `vm-a` and VM `vm-b` produce interleaved messages `alpha` and `beta` in turns `turn-a` and `turn-b`, with labels `review-g1-r1` and `review-g2-r1` in stage and step `review`
- **THEN** the human event text contains `[review review-g1-r1] > alpha` and `[review review-g2-r1] > beta`, without either raw VM or turn ID
- **AND** in JSON mode each corresponding `agent.message` record contains its original `vm`, `turn` and `turnLabel`

## ADDED Requirements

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
