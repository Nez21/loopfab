# Proposal

## Why

Agent and check VMs boot with the microsandbox default size. A repository whose check installs dependencies and runs a type checker and test runner across several packages, such as loopfab itself, is killed for lack of memory. Without a way to size the VMs, loopfab cannot build its own repository.

## What Changes

- `.loopfab/config.yaml` accepts `agent.cpus` and `agent.memoryMib` for every agent and reviewer VM.
- It accepts `build.check.cpus` and `build.check.memoryMib` for the build check VM.
- Unset values keep the microsandbox default.

## Capabilities

### Modified Capabilities

- `cli/config` adds VM size settings.
- `stations/build` runs the check VM with the requested size.

## Impact

`@loopfab/attempt` check input, `@loopfab/build` input, and the CLI config, settings and agent VM spec. The full example config documents the new keys.
