# Proposal

## Why

`verify`, `review` and `script` steps say whether a run is acceptable. Nothing says how good it is, so a new model, instruction file or skill can only be judged by reading diffs. `loopfab stats` shows what a run cost, but not what that cost bought.

## What Changes

- A repository can define scorers in `.loopfab/scorers/<name>.md`: labels with scores, a passing score, and a rubric as the body.
- New command `loopfab score <id>`: for each scorer, an agent in a fresh VM reads the finished change and picks one label with a reason. loopfab turns the label into the score.
- A scorer judges the finished change, or with `target: <stage>` how the agent worked in that stage, from the transcripts that `keep-transcripts` stores.
- Scoring only runs on command. It never changes a branch, a run or a workflow, and a low score does not change the exit code.
- `--scorer <name>` picks scorers. `--issue <file>` gives the judge the issue text of runs that have neither a spec change nor transcripts.
- Results are appended to `refs/loopfab/scores/<id>`, and `loopfab stats <id>` shows them. The turns also appear in telemetry.
- New config section `score.agent`, so the judge can use another model than the agent that wrote the code.

This change needs `keep-transcripts` first.

Not in this change: scoring inside workflows and benchmarks (M14, which will use this command's parts). Workflow steps with `agent: <name>` are a separate change.

## Capabilities

### New Capabilities

- `stations/score`: judge one finished change, or the turns of one stage, against one rubric.
- `runs/scores`: keep an append-only log of scores for each work item.
- `cli/score`: define scorers and run them with `loopfab score`.

### Modified Capabilities

- `cli/stats`: record telemetry for `loopfab score`, and show scores in `loopfab stats <id>`.

## Impact

- New package `packages/stations/score`; the diff inputs of the conformance check move from `packages/stations/verify` to `packages/attempt` so both stations use them.
- `packages/contracts` and `packages/adapters/state-gitref`: a score log beside the telemetry log, on shared code.
- `apps/cli`: scorer loader, `score` command, `score.agent` settings, `stats`.
- `examples/full/.loopfab`, `CHANGELOG.md` and the `AGENTS.md` files. No new dependency.
