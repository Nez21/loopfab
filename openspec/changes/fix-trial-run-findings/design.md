## Context

The propose skill reads `openspec list --json` and stops when `root` is null. OpenSpec 2.2.0 in the agent image reports a root for a config file, `project.md`, or a `specs/` or `changes/` folder; an `openspec/` folder with anything else is not a root.

## Goals / Non-Goals

- Goal: refuse early with the fix in the message.
- Non-goal: create the project for the user, or detect a config that names an unregistered store.

## Decisions

- The OpenSpec adapter owns the detection, as `isOpenSpecProject(paths)`; the CLI lists the paths of the base commit.
- A workflow checks before its first record is saved. A run recorded on a base without a project could never continue, because a rerun reuses that base.
- Only new runs are checked, so a run already in progress can still be resumed.
- The check comes before the clean worktree check, so the first message names the missing project.

## Risks / Trade-offs

- The rule copies OpenSpec's root detection, so a new OpenSpec version in the image needs it checked again.
