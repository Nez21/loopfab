# Proposal

## Why

An approval gate stops every run, even when only a few paths need a person's decision. A mistake in `workflows:` also shows up only when a run starts, and nothing shows what a workflow with `extends` ends up as.

## What Changes

- An approval gate takes `when: { paths: [...] }` with globs and `@name` groups. It waits only when the change touches one of them, and otherwise continues as if approved.
- `loopfab workflow check` checks the config in the worktree before it is committed, and warns about workflows that are valid but probably wrong.
- `loopfab workflow show [name]` lists the workflows, or prints one with its inherited steps filled in, as text or as a Mermaid diagram.
- **Breaking:** a workflow in which archive steps and conditional gates can loop without running a stage is refused. Such a loop does not count against `maxSteps` and would never end.

## Capabilities

### New Capabilities

- `cli/workflow-tools`: check and show workflows without running them.

### Modified Capabilities

- `cli/config`: the `when` key of approval gates, and the refused loops.
- `cli/workflow`: how a conditional gate decides whether to wait.

## Impact

- `apps/cli/src`: `workflow.ts`, `config.ts`, `workflow-run.ts`, `command.ts` and a new module for the two commands.
- `packages/stations/build` exports its path matching, so gates and protected paths agree.
- `examples/full/.loopfab/config.yaml`, `CHANGELOG.md`, `apps/cli/AGENTS.md`.
