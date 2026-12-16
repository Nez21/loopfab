## Why

loopfab commits with fixed messages such as `loopfab: <id>`. In the first trials those commits did not follow this repository's Conventional Commits rules, so every landed result had to be reworded by hand.

## What Changes

- `.loopfab/config.yaml` accepts `commits:` with optional `spec`, `build`, `tests` and `archive` templates. Each is one line containing `{id}`, which becomes the work item ID.
- Spec, build, verify and archive commits, both from single stages and from workflows, use the template from the base commit's config, or the current message when none is set.
- The verify station publishes its tests with the message it is given instead of a fixed one.
- This repository sets Conventional Commits templates.

## Capabilities

### Modified Capabilities

- `cli/config`: configure commit message templates.

## Impact

`apps/cli/src/config.ts`, the stage commands and workflow runner in `apps/cli`, `packages/stations/verify/src/station.ts`, the example and repository configs, tests and CHANGELOG.
