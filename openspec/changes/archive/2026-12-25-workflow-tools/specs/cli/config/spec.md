# Repository Config Specification Delta

## ADDED Requirements

### Requirement: Limit a gate to paths

An approval gate MAY set `when.paths`, a non-empty list of path globs and group references with the meaning they have in `build.protected`. The run SHALL be refused with exit 2, naming the setting, when the list is empty or names an unknown group.

#### Scenario: Unknown group

- **WHEN** the gate `approve` of the workflow `gated` sets `when.paths: ["@db"]` and no group is called `db`
- **THEN** the run is refused and the message names `workflows.gated.steps.approve.when.paths` and `@db`

#### Scenario: Empty list

- **WHEN** a gate sets `when.paths: []`
- **THEN** the run is refused and the message names that setting

### Requirement: Refuse loops that run no stage

The run SHALL be refused with exit 2, naming the steps, when a workflow has a loop made only of archive steps, along any of their routes, and gates with `when`, along their `approved` route.

#### Scenario: Two conditional gates

- **WHEN** two gates with `when` route `approved` to each other
- **THEN** the run is refused and the message names both steps

#### Scenario: A stage in the loop

- **WHEN** a gate with `when` routes `approved` to a build step that routes `published` back to the gate
- **THEN** the config is accepted

#### Scenario: A gate that always waits

- **WHEN** a gate without `when` routes `rejected` to itself
- **THEN** the config is accepted
