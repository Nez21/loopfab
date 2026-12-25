# Repository Config Specification Delta

## ADDED Requirements

### Requirement: Name groups of paths

`.loopfab/config.yaml` SHALL accept `paths`, a map from a group name to a list of path globs. A name SHALL consist of lowercase letters, digits and single hyphens. An entry of `build.protected` that starts with `@` and has no `/` SHALL stand for the globs of the group with that name.

#### Scenario: Group and glob together

- **WHEN** the config sets `paths.ci: [".github/", "nx.json"]` and `build.protected: ["@ci", "**/.npmrc"]`
- **THEN** a build protects `.github/`, `nx.json` and `**/.npmrc`

#### Scenario: Path that starts with an at sign

- **WHEN** the config sets `build.protected: ["@types/**"]`
- **THEN** the entry is used as a glob

### Requirement: Refuse invalid path groups

A command SHALL be refused with exit code 2, before any VM starts, when `build.protected` names an unknown group, a group contains a reference, or a group name is invalid. The message SHALL name the setting, and for an unknown group list the known ones.

#### Scenario: Unknown group

- **GIVEN** the only configured group is `ci`
- **WHEN** the config sets `build.protected: ["@cd"]`
- **THEN** the command is refused naming `build.protected`, `@cd`, `agent-skills` and `ci`

#### Scenario: Group in a group

- **WHEN** the config sets `paths.all: ["@ci"]`
- **THEN** the command is refused naming `paths.all`

#### Scenario: Invalid name

- **WHEN** the config sets `paths.CI`
- **THEN** the command is refused naming `paths.CI`

### Requirement: Protect the agent skill folders by default

The built-in group `agent-skills` SHALL hold `.agents`, `.agents/skills/`, `.codex` and `.codex/skills/`. A build SHALL protect the paths of this group whether or not `build.protected` is set or names it. A group of the same name under `paths` SHALL replace it, and an empty list SHALL protect nothing by default.

#### Scenario: No configuration

- **GIVEN** the base has no `.loopfab/config.yaml`
- **WHEN** a build runs
- **THEN** it protects the four built-in paths and its prompt names them

#### Scenario: Other protected paths

- **WHEN** the config sets `build.protected: [nx.json]`
- **THEN** a build protects `nx.json` and the four built-in paths

#### Scenario: Turned off

- **WHEN** the config sets `paths.agent-skills: []`
- **THEN** a build may change `.agents/skills/testing/SKILL.md`

## MODIFIED Requirements

### Requirement: Configure protected paths

`.loopfab/config.yaml` SHALL accept `build.protected`, a list of path globs and group references, empty by default.

#### Scenario: Protected globs

- **WHEN** the config sets `build.protected: [nx.json, "**/tsconfig*.json"]`
- **THEN** the config is accepted and the build station protects those paths

#### Scenario: Not a list

- **WHEN** the config sets `build.protected: nx.json`
- **THEN** the command is refused with exit code 2 and names `build.protected`
