# cli/config Specification

## Purpose

Let a repository keep its loopfab settings in `.loopfab/config.yaml`, read from the run's base commit so uncommitted edits and the agent cannot change them, with flags and environment variables taking precedence.

## Requirements

### Requirement: Read repository settings from the base commit

`loopfab build` and `loopfab spec` SHALL read `.loopfab/config.yaml` from the run's base commit, not the worktree. A missing file SHALL mean built-in defaults. The file SHALL hold `version: 1` and only known keys; any other content SHALL refuse the run with exit code 2 and name the offending path.

#### Scenario: No config file

- **WHEN** the base commit has no `.loopfab/config.yaml`
- **THEN** the run uses flags, environment variables and built-in defaults

#### Scenario: Unknown key

- **WHEN** the config contains `build.check.timeoutSecs`
- **THEN** the run is refused with exit code 2 before any VM starts and the message names `build.check.timeoutSecs`

#### Scenario: Resumed run

- **WHEN** a recorded run continues after the config changed on `HEAD`
- **THEN** the run reads the config at its recorded base

### Requirement: Resolve each setting in a fixed order

Each setting SHALL come from its flag, then its environment variable when it has one, then the config, then a built-in default. A required setting with no source SHALL refuse the run and name every source that could supply it.

#### Scenario: Check command from the config

- **WHEN** the config sets `build.check.command` and `--check` is not given
- **THEN** the build runs that command as its check

#### Scenario: Flag overrides the config

- **WHEN** the config sets `build.maxRepairs: 2` and the user passes `--max-repairs 0`
- **THEN** the build runs with no repairs

#### Scenario: Missing model

- **WHEN** neither `--model`, `LOOPFAB_MODEL` nor `agent.model` is set
- **THEN** the run is refused with exit code 2 and the message names all three
