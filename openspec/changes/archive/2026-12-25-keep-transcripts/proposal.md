# Proposal

## Why

A finished run keeps its commits, findings and token counts, but not how the agent got there. The messages, commands and output of each turn are printed once and lost. Without them nobody can look up why a build went wrong, and scorers (`score-runs`) can only judge the final diff.

## What Changes

- Every agent turn is kept at `refs/loopfab/transcripts/<id>`: its prompt, messages, commands and command output, with the stage, step, model and outcome. Secrets that loopfab holds are redacted first.
- New command `loopfab transcript <id>` lists the kept turns, and `loopfab transcript <id> <number>` prints one.
- New config key `transcripts: false` turns it off. It is on by default.
- Long command output is shortened in the middle, and a turn has a size limit.

Not in this change: agent reasoning, which the adapter does not pass on; automatic deletion of old transcripts; and transcripts of runs that finished before this change.

## Capabilities

### New Capabilities

- `runs/transcripts`: keep the transcripts of a work item's turns.
- `cli/transcripts`: record the turns of each command and show them.

### Modified Capabilities

None. Telemetry still holds no prompts, messages or output.

## Impact

- `packages/contracts`: a `Transcripts` service with a fake; `turn.started` carries the prompt inside the process.
- `packages/attempt`: `runAgentTurn`, the only place that runs a turn, reports the prompt.
- `packages/adapters/state-gitref`: `makeGitTranscripts`, with the compare-and-swap retry shared with telemetry.
- `apps/cli`: recording in the event reporter, the `transcript` command and the config key.
- `examples/full/.loopfab/config.yaml`, `CHANGELOG.md`, `AGENTS.md` files. No new dependency.
