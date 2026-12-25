# cli/workflow-tools Specification

## Purpose

Lets a person check and read the workflows of a repository before running them, without an agent, a VM or an API key.

## Requirements

### Requirement: Check the config in the worktree

`loopfab workflow check` SHALL read `.loopfab/config.yaml` from the worktree and apply the checks a run applies to that file. It SHALL exit 0 when the file is valid or missing, and exit 2 with every problem found otherwise. It SHALL NOT start a VM or need a model, an image or an API key.

#### Scenario: Uncommitted mistake

- **GIVEN** an uncommitted edit that routes `published` to a missing step `deploy`
- **WHEN** the user runs `loopfab workflow check`
- **THEN** it exits 2 and names that route

#### Scenario: Outside a repository

- **WHEN** the command runs outside a Git repository
- **THEN** it exits 2 and says so

### Requirement: Warn about suspicious workflows

For each configured workflow, `loopfab workflow check` SHALL warn on stderr, and still exit 0, about a step that cannot be reached from the start, a workflow that cannot reach `done`, a verify step without `verify.acceptance.command`, and an entry of a gate's `when.paths` that is also a protected path, which a build can never change.

#### Scenario: Unreachable step

- **WHEN** no route leads to the step `audit`
- **THEN** a warning names the workflow and `audit`, and the exit code is 0

#### Scenario: Gate on a protected path

- **GIVEN** `build.protected: ["@ci"]`
- **WHEN** a gate sets `when.paths: ["@ci"]`
- **THEN** a warning names the gate and the protected entries

### Requirement: Show workflows

`loopfab workflow show` SHALL list the workflows of the worktree config and the built-in ones. With a name, it SHALL print that workflow with inherited steps filled in: the start, the step limit, and for each step its kind, limits, conditions and routes, with the steps in the order they are reached. An unknown name SHALL exit 2 and list the known names.

#### Scenario: Extended workflow

- **GIVEN** a workflow `gated` that extends `feature` and adds a gate
- **WHEN** the user runs `loopfab workflow show gated`
- **THEN** the output holds the gate, the inherited steps and the inherited limit of 12 steps

#### Scenario: No config file

- **WHEN** the repository has no `.loopfab/config.yaml`
- **THEN** `loopfab workflow show` lists `feature` and `fix`

### Requirement: Draw a workflow

`loopfab workflow show <name> --mermaid` SHALL print the workflow as a Mermaid flowchart with a `start` node that leads to the first step, one node per step and one for each of `done` and `stop` that a route names. Routes from one step to the same target SHALL share one arrow, labelled with their outcomes unless all routes of the step go to that target. The main path SHALL have thick arrows and other routes dotted ones.

#### Scenario: Built-in fix

- **WHEN** the user runs `loopfab workflow show fix --mermaid`
- **THEN** the path `start`, `build`, `review`, `archive`, `done` has thick arrows
- **AND** a dotted arrow labelled `findings` goes from `review` to `repair`

#### Scenario: Outcomes with one target

- **WHEN** `clean` and `incomplete` of a review step both lead to `archive`, and `findings` leads elsewhere
- **THEN** one arrow to `archive` is labelled with both outcomes

### Requirement: Say when runs use another config

Both commands SHALL print a note on stderr when the worktree config differs from the one at `HEAD`, because a new run reads the committed file.

#### Scenario: Uncommitted edit

- **GIVEN** an uncommitted change to `.loopfab/config.yaml`
- **WHEN** the user runs `loopfab workflow show`
- **THEN** stderr says that runs use the version at `HEAD` until the change is committed

### Requirement: Choose the main path

The main path SHALL start at the first step and follow the successful outcome of each step: `published`, `clean`, `passed`, `approved` or `archived`. If these outcomes do not lead to `done`, the main path SHALL be the shortest path from the start to `done`. It SHALL NOT depend on step names.

#### Scenario: Shortcut to done

- **GIVEN** a workflow whose first review routes `clean` to a second review and `incomplete` to `done`
- **WHEN** the user draws it
- **THEN** the main path goes through the second review

#### Scenario: Renamed and inserted steps

- **GIVEN** a workflow with its own step names and two review steps in a row
- **WHEN** the user draws it
- **THEN** every step is drawn, and both review steps are on the main path with the review colour

#### Scenario: No path to done

- **WHEN** no route of the workflow reaches `done`
- **THEN** the diagram is still printed, with dotted arrows only

### Requirement: Draw routes back as nodes

A route that returns to a step already passed on the way to it SHALL end in a node of its own that names the step, instead of an arrow to that step. Apart from the link between a spec step and the user, no arrow of the diagram SHALL close a loop.

#### Scenario: Repair returns to review

- **WHEN** the user draws the built-in `feature`
- **THEN** `repair` leads to a node `↩ review`, and no arrow goes from `repair` to the `review` step

#### Scenario: Step that repeats itself

- **WHEN** a step has a route to itself
- **THEN** that route ends in a node that names the step

### Requirement: Show where the user answers questions

A spec step without `feedback` SHALL be linked in both directions to a node for the user, labelled as questions and answers. A spec step with `feedback` SHALL say in its label that it may ask the user. Neither SHALL appear when `spec.maxQuestionRounds` is 0.

#### Scenario: Questions in feature

- **WHEN** the user draws the built-in `feature`
- **THEN** `spec` is linked to a node for the user
- **AND** the labels of `revise` and `clarify` say that they may ask

#### Scenario: Questions turned off

- **GIVEN** `spec.maxQuestionRounds: 0`
- **WHEN** the user draws the built-in `feature`
- **THEN** the diagram has no node for the user and no label about asking

### Requirement: Label and colour the steps

Each step node SHALL show the step name, and its kind and limits where the name does not already say them. A gate with `when.paths` SHALL show its paths, shortened after the second one. Steps SHALL be coloured by kind, and a step that cannot be reached SHALL be marked. Characters that Mermaid treats specially SHALL be escaped.

#### Scenario: Steps of one kind

- **WHEN** the user draws the built-in `feature`
- **THEN** `build`, `fix` and `repair` have the same colour, and `repair` shows the build stage and its limit of 2 runs

#### Scenario: Glob with special characters

- **WHEN** a gate waits for the path `data/"raw"/**`
- **THEN** the diagram is valid Mermaid and shows that path

### Requirement: Choose a diagram theme

`--theme` SHALL accept `auto`, `light` and `dark`, with `auto` as the default. `auto` SHALL set only node colours. `light` and `dark` SHALL also set the arrow, text and label colours for a background of that kind. `--theme` without `--mermaid` SHALL exit 2 before anything is printed on stdout. Another value SHALL be rejected like an invalid value of any other flag.

#### Scenario: Dark theme

- **WHEN** the user runs `loopfab workflow show feature --mermaid --theme dark`
- **THEN** the diagram starts with a Mermaid configuration for a dark background, and its nodes use dark fills with light text

#### Scenario: Theme without a diagram

- **WHEN** the user runs `loopfab workflow show feature --theme dark`
- **THEN** it exits 2 and says that `--theme` needs `--mermaid`

### Requirement: Show script steps

`loopfab workflow show <name>` SHALL print a script step with its command, `maxRuns` and allowed hosts. The Mermaid diagram SHALL give script steps their own colour in every theme and show the first line of the command, shortened when it is long. The `passed` route SHALL be the successful one when the main path is chosen.

#### Scenario: Audit in the diagram

- **WHEN** a workflow routes review `clean` to `audit` and audit `passed` to verify
- **THEN** the thick path goes through `audit`, and its node shows the command

#### Scenario: Characters with a meaning in Mermaid

- **WHEN** a command holds quotes, `<`, `|` or `#`
- **THEN** the diagram is valid Mermaid and shows those characters
