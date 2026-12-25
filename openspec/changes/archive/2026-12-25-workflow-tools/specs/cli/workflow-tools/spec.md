# Workflow Tools Specification Delta

## Purpose

Lets a person check and read the workflows of a repository before running them, without an agent, a VM or an API key.

## ADDED Requirements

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

`loopfab workflow show <name> --mermaid` SHALL print the workflow as a Mermaid flowchart with one node per step, one for each of `done` and `stop` that a route names, and one labelled edge per route.

#### Scenario: Built-in fix

- **WHEN** the user runs `loopfab workflow show fix --mermaid`
- **THEN** the output is a Mermaid flowchart with an edge from `review` to `repair` labelled `findings`

### Requirement: Say when runs use another config

Both commands SHALL print a note on stderr when the worktree config differs from the one at `HEAD`, because a new run reads the committed file.

#### Scenario: Uncommitted edit

- **GIVEN** an uncommitted change to `.loopfab/config.yaml`
- **WHEN** the user runs `loopfab workflow show`
- **THEN** stderr says that runs use the version at `HEAD` until the change is committed
