## Why

Every run repeats the same flags: the check command, model, image, timeouts and limits. Those are facts about the repository, so they belong in the repository, and the agent must not be able to change them for its own run.

## What Changes

- `loopfab build` and `loopfab spec` read `.loopfab/config.yaml` from the run's base commit. A missing file means built-in defaults; an invalid file refuses the run with exit 2.
- Each setting resolves as flag, then environment variable, then config, then built-in default. `--check` becomes optional when the config names a check command.
- The build station treats `.loopfab/` as a protected check input, so a candidate that touches it ends as `gate-changed`.
- YAML is parsed with the `yaml` package (2.9.1, no dependencies).

## Capabilities

### New Capabilities

- `cli/config`: repository configuration for the CLI.

### Modified Capabilities

- `stations/build`: protect the loopfab configuration.

## Impact

- `apps/cli`: new `config.ts`; flags become overrides; preflight loads the config at the base.
- `packages/stations/build`: intake protects `.loopfab/`.
- New catalog dependency `yaml`.
