# Spec Delta

## ADDED Requirements

### Requirement: Configure the agent of a stage

`spec`, `build`, `review` and `verify` SHALL each accept an `agent` section with the keys of the top-level `agent` section. It SHALL apply to every agent turn of that stage, including reviewers, and to every workflow step that runs the stage. A key the stage does not set SHALL inherit the top-level value.

#### Scenario: Review uses another model

- **GIVEN** the config sets `agent.model: model-a` and `review.agent.model: model-b`
- **WHEN** a `feature` workflow runs without `--model` or `LOOPFAB_MODEL`
- **THEN** every review turn uses `model-b` and the spec, build and verify turns use `model-a`

#### Scenario: Other keys are inherited

- **GIVEN** the config sets `agent: { model: model-a, cpus: 4 }` and `build.agent.memoryMib: 16384`
- **WHEN** a build runs
- **THEN** its agent uses `model-a` in a VM with 4 CPUs and 16384 MiB

#### Scenario: Flag covers every stage

- **GIVEN** the config sets `review.agent.model: model-b`
- **WHEN** the user runs a workflow with `--model model-c`
- **THEN** every stage uses `model-c`

#### Scenario: Unknown key in a stage agent

- **WHEN** the config sets `review.agent.judge`
- **THEN** the command is refused with exit code 2 and names `review.agent.judge`

### Requirement: Limit the network of agent VMs

`agent.allow` and `<stage>.agent.allow` SHALL accept a list of `host:port`, which may be empty. The agent VMs of a stage SHALL reach the model endpoint and the first list set of the stage's `allow`, the top-level `allow`, and `dependencies.fetch.allow` when `dependencies.agentNetwork` is true. With none set they SHALL reach only the model endpoint. Lists SHALL replace each other, not merge.

#### Scenario: Close one stage

- **GIVEN** `dependencies.agentNetwork: true` with `fetch.allow: [registry.npmjs.org:443]`, and `review.agent.allow: []`
- **WHEN** a workflow runs a build and a review
- **THEN** build agents reach the registry and reviewers reach only the model endpoint

#### Scenario: Stage list replaces the shared list

- **GIVEN** `agent.allow: [a.example:443]` and `spec.agent.allow: [b.example:443]`
- **WHEN** a spec agent starts
- **THEN** it reaches `b.example:443` and the model endpoint, and not `a.example:443`

#### Scenario: Invalid entry

- **WHEN** the config sets `build.agent.allow: [registry.npmjs.org]`
- **THEN** the command is refused with exit code 2 and names `build.agent.allow`

### Requirement: Give a stage extra instructions

The text of `.loopfab/stages/<stage>.md` at the run's base commit, for `spec`, `build`, `review` or `verify`, SHALL be given as instructions to every agent turn of that stage and of no other stage. Worktree edits SHALL have no effect. Without the file the stage runs as before.

#### Scenario: Build instructions

- **GIVEN** the base commit has `.loopfab/stages/build.md`
- **WHEN** a workflow builds, repairs and reviews
- **THEN** the build and repair turns get its text and the review turns do not

#### Scenario: Uncommitted instructions

- **WHEN** `.loopfab/stages/review.md` exists only in the worktree
- **THEN** a review runs without it

### Requirement: Refuse invalid instruction files

A run SHALL be refused with exit code 2 before any VM starts, naming the path, when `.loopfab/stages/` at the base commit holds an entry not named after a stage, or a file that is not a regular file, is not UTF-8 text, is blank, or is larger than 16 KiB.

#### Scenario: Misspelled stage

- **WHEN** the base commit has `.loopfab/stages/reveiw.md`
- **THEN** the run is refused with exit code 2 and the message names `.loopfab/stages/reveiw.md` and the known stages

#### Scenario: File too large

- **WHEN** `.loopfab/stages/build.md` is 20 KiB
- **THEN** the run is refused with exit code 2 and the message names the file and the limit

## MODIFIED Requirements

### Requirement: Resolve each setting in a fixed order

Each setting SHALL come from its flag, then its environment variable when it has one, then the config, then a built-in default. Within the config, an agent setting SHALL come from the stage's `agent` section, then the top-level `agent` section. A required setting with no source SHALL refuse the run and name every source that could supply it.

#### Scenario: Check command from the config

- **WHEN** the config sets `build.check.command` and `--check` is not given
- **THEN** the build runs that command as its check

#### Scenario: Flag overrides the config

- **WHEN** the config sets `build.maxRepairs: 2` and the user passes `--max-repairs 0`
- **THEN** the build runs with no repairs

#### Scenario: Missing model

- **WHEN** a build runs and neither `--model`, `LOOPFAB_MODEL`, `build.agent.model` nor `agent.model` is set
- **THEN** the run is refused with exit code 2 and the message names all four

### Requirement: Size the agent and check VMs

The repository config SHALL accept positive integer `agent.cpus` and `agent.memoryMib`, applied to every agent and reviewer VM of a run unless the stage's `agent` section sets its own, and `build.check.cpus` and `build.check.memoryMib`, applied to the build check VM. An unset size SHALL leave the microsandbox default.

#### Scenario: Sized check

- **WHEN** the config sets `build.check.memoryMib: 8192` and `build.check.cpus: 4`
- **THEN** the build check VM is created with 4 CPUs and 8192 MiB

#### Scenario: Sized agent

- **WHEN** the config sets `agent.memoryMib: 4096` and no stage sets its own
- **THEN** build agents, spec agents and reviewers run in VMs with 4096 MiB

#### Scenario: Invalid size

- **WHEN** the config sets `agent.cpus: 0`
- **THEN** the command is refused with exit code 2 and names `agent.cpus`
