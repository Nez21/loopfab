# Proposal

## Why

`build.protected` is one anonymous list, so a set of paths cannot be named and used again elsewhere, such as in the path-conditional gates planned next. It also leaves a gap: Codex offers every agent the skills in `.agents/skills/` and `.codex/skills/` of the tree it works on, so a build can add a skill that its own reviewers see unless the repository knows to list both folders.

## What Changes

- `.loopfab/config.yaml` takes `paths:`, named groups of path globs. `build.protected` accepts `@name` next to plain globs.
- **Breaking:** the built-in group `agent-skills` (the two skill folders) is always protected, with or without `build.protected`. A repository can replace the group under `paths:`, and `[]` turns it off.
- A glob that ends in `/` matches a folder and everything in it, hidden files included.
- An unknown group, a group that refers to another group and an invalid group name are refused with exit code 2.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli/config`: named path groups, the built-in group, and references in `build.protected`.
- `stations/build`: folder globs in the path rules.

## Impact

- `apps/cli/src` (config decoding and path rules) and `packages/stations/build/src/intake.ts`, with their tests.
- `examples/full/.loopfab/config.yaml`, `CHANGELOG.md`, `AGENTS.md` files.
- Build and repair prompts now always name the skill folders unless the group is empty.
- Repositories that keep skills in these folders must change them outside a loopfab build or replace the group.
