## Why

The verify station can write hidden acceptance tests and judge a build from them, but nothing runs it. A user needs a command to verify a published build, settings for the test command and paths, and a way to read the verdicts afterwards.

## What Changes

- New `loopfab verify <id>` verifies the published build `loopfab/build/<id>` from the build run's recorded base with `@loopfab/verify`, the Codex agent and the OpenSpec adapter, and records the run under `refs/loopfab/runs/verify/<id>`.
- It prints the outcome, each scenario's verdict with its reason and failure message, tests that name no planned scenario, and the tests branch `loopfab/verify/<id>`.
- Exit codes: 0 passed or skipped, 3 quota, 4 any other outcome, 1 stage failure, 2 refused before any VM starts.
- New `verify:` config section: `verify.acceptance.command` (required, no default), `verify.acceptance.paths`, `verify.acceptance.timeoutSeconds`, `verify.acceptance.image`, `verify.acceptance.cpus`, `verify.acceptance.memoryMib` and `verify.maxRepairs`, with matching flags.
- `loopfab status` lists verify runs and `loopfab status <id>` shows one.

## Capabilities

### New Capabilities

- `cli/verify`: the `loopfab verify` command.

### Modified Capabilities

- `cli/config`: adds the `verify:` settings.
- `cli/status`: shows verify runs.

## Impact

- `apps/cli`: `verify.ts`, `command.ts`, `config.ts`, `settings.ts`, `request.ts`, `status.ts` and their tests. `@loopfab/verify` becomes a CLI dependency.
- `examples/full/.loopfab/config.yaml` documents the new keys, and `examples.test.ts` checks their defaults.
- No workflow change: `add-verify-step` adds verify to the workflows.
