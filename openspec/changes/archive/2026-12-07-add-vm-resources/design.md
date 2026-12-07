# Design

## Context

`SandboxSpec` already accepts `cpus` and `memoryMib`, validated as positive integers. Neither the agent VM built in `apps/cli/src/agent.ts` nor the check VM created by `runCheck` in `packages/attempt/src/check.ts` sets them.

## Goals / Non-Goals

Let a repository size its agent and build check VMs. Flags, environment variables, spec check and archive VM sizes, and host capacity checks are out of scope.

## Decisions

- Sizes are repository settings only, read from the base commit like the other config keys. They describe what the repository's check needs, so they belong with the check command.
- `agent.cpus` and `agent.memoryMib` apply to every VM built from the agent spec: build and spec agents, spec reviewers and code reviewers.
- `build.check.cpus` and `build.check.memoryMib` apply to the build check VM through a new optional `resources` field on the attempt `CheckSpec`. Other checks keep the default.
- Values are positive integers. The CLI does not cap them; a size the host cannot provide fails VM creation, which already ends as a stage failure.

## Risks / Trade-offs

- A large size on a small host fails at VM creation rather than at preflight. The stage failure names the VM operation, which is enough to act on.

## Migration Plan

None. Existing configs keep the default size.
