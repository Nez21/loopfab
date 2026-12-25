# Proposal

## Why

A workflow can only run loopfab's own stages. A repository that wants a dependency audit, a licence check or a slow end-to-end suite between review and archive has to squeeze it into `build.check.command`, where it runs on every repair, has no network, and cannot have its own route.

## What Changes

- Custom steps come in two kinds with their own keys: `script` runs a command and its exit code decides; `agent` runs an agent with the repository's own prompt. This change adds `script`. `agent` is a separate change, and until then the config refuses it.
- A script step looks like this: `audit: { script: pnpm audit, on: { passed: verify, failed: repair } }`.
- The script runs in a fresh VM on the latest build commit, with the dependencies installed as for the build check. It cannot change the branch.
- Exit code 0 is `passed`. Any other exit code and a timeout are `failed`, and the output becomes feedback for the next build step with `feedback: true`.
- The VM has no network unless the step lists hosts under `allow`. It never holds the API key.
- A step can set `image`, `timeoutSeconds`, `cpus`, `memoryMib` and `maxRuns`. Script steps count against `maxSteps`.
- `workflow show`, the Mermaid diagram, `status`, `evidence` and the final summary cover script steps.

## Capabilities

### New Capabilities

- `stations/script`: run one repository command on a build commit in a VM and report whether it passed.

### Modified Capabilities

- `cli/config`: declare script steps and refuse invalid ones.
- `cli/workflow`: run script steps, send their failures to the build, and count them against `maxSteps`.
- `cli/workflow-tools`: show script steps as text and in diagrams.
- `cli/evidence`: count script runs in the loop.

## Impact

- New package `packages/stations/script`.
- `packages/attempt`: takes over `checkDependencies` from `packages/stations/build`, because a station may only depend on libraries.
- `apps/cli`: `workflow.ts`, `workflow-run.ts`, `workflow-tools.ts`, `workflow-diagram.ts`, `summary.ts`, `evidence.ts`, `command.ts`.
- `examples/full/.loopfab/config.yaml`, `CHANGELOG.md`, `AGENTS.md` files.
- Existing configs and recorded runs keep working.
