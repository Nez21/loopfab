## Why

`loopfab spec` and `loopfab build` each run one stage, and the user decides what happens next: merge the spec, start the build, rewrite the spec when the build shows it was wrong. That routing is the same every time, so it belongs in configuration.

## What Changes

- `.loopfab/config.yaml` gains `workflows:`. A workflow has a start step, a step budget (`maxSteps`, default 6) and named steps. Each step runs one stage (`spec` or `build`) and maps that stage's outcomes to the next step, `done` or `stop`. An outcome without a route stops the workflow.
- Two workflows are built in and can be overridden by name: `feature` (spec → build from the spec commit → on `check-failed` revise the spec with the build's feedback → build again) and `fix` (build only).
- New command `loopfab run <workflow> <issue>`. It records the workflow at `refs/loopfab/runs/workflow/<id>`, gives every step its own stage record, and continues a paused or interrupted workflow when rerun.
- A build step that follows a published spec builds the committed change on top of the spec commit, so the user no longer merges the spec first.
- `quota` and questions pause the workflow (exit 3 and 5) and cannot be routed. Done exits 0; stop and an exhausted budget exit 4.
- `loopfab status` lists workflow runs and shows their steps.

## Capabilities

### New Capabilities

- `cli/workflow`: run a configured workflow over the spec and build stages.

### Modified Capabilities

- `cli/config`: declare workflows.
- `cli/status`: show workflow runs.

## Impact

- `apps/cli`: workflow schema and validation in the config, a runner, the `run` command and status output. Stations and adapters are unchanged.
