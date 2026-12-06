## Why

The spec station drafts, interviews, checks and reviews an OpenSpec change, but nothing lets a user run it. Runs and branches are also keyed by work item ID alone, so a spec run and a build run for the same issue would collide on `refs/loopfab/runs/<id>` and on `loopfab/<id>`.

## What Changes

- **BREAKING** Run refs, checkpoint refs and published branches are namespaced by stage: `refs/loopfab/runs/<stage>/<id>`, `refs/loopfab/checkpoints/<stage>/<id>`, `loopfab/build/<id>` and `loopfab/spec/<id>`. Runs recorded under the old layout are no longer listed or resumed.
- **BREAKING** `loopfab run` is renamed `loopfab build`, matching the stage it runs and its branch and run ref namespace.
- New `loopfab spec <issue>` runs the spec station with the OpenSpec adapter. When the agent asks questions, an interactive terminal asks them and continues the run in the same process; otherwise the command prints the questions and exits 5, and `--answers <file>` supplies the replies on the next run.
- `loopfab status` lists runs of every stage and shows a spec run's checks, reviews and pending questions.

## Capabilities

### New Capabilities

- `cli/spec`: draft a spec from an issue file and answer the agent's questions.

### Modified Capabilities

- `runs/gitref`: refs are namespaced by stage.
- `stations/build`: publishes `loopfab/build/<id>`.
- `cli/build` (renamed from `cli/run`): the command is `loopfab build`; it checks and names the stage-namespaced branch and run ref.
- `cli/status`: covers every stage.

## Impact

- `packages/adapters/state-gitref`: `makeGitRunState(repository, stage)`.
- `packages/stations/build`: branch name.
- `apps/cli`: new `spec` command, shared agent flags and preflight, stage-aware status, dependency on `@loopfab/spec` and `@loopfab/spec-egm-openspec`.
- Building from a published change folder is a separate change.
