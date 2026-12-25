# Proposal

## Why

loopfab parses token usage from every Codex turn and drops it, and turn and check times exist only in the live event stream. After a run ends there is no record of what it cost or where the time went, so scorers and benchmarks (M13, M14) have nothing to compare, and the step budget and repair limits are tuned by guess.

## What Changes

- The Agent contract's `run` reports the token usage of a successful turn when the provider gives it. The Codex adapter returns the usage of its `turn.completed` record.
- Every `*.ended` event carries `durationMs`, and `turn.ended` also carries `usage` when the turn reported one. The event `version` stays 1 (unreleased).
- A new `Telemetry` port in contracts appends opaque entries to a work item's log and reads them back. `@loopfab/state-gitref` stores the log as commits on `refs/loopfab/telemetry/<id>`, apart from run refs.
- `loopfab run`, `spec`, `build`, `review` and `verify` record one telemetry entry per invocation of a work item: command, workflow, base, config digest, model, start, duration, exit code and outcome, and each turn and check with its stage, step, label, duration, outcome and token usage. Entries hold no prompts, messages, commands, output or secrets. A failed telemetry save warns and keeps the exit code.
- New `loopfab stats` lists recorded work items with turn, token and time totals. `loopfab stats <id>` shows totals per invocation and per step, and `--json` prints the stored entries as JSON Lines.

## Capabilities

### New Capabilities

- `runs/telemetry`: the Telemetry port, an append-only log of opaque entries per work item, safe against concurrent appends.
- `cli/stats`: recording one telemetry entry per command invocation, and the `loopfab stats` command that reads them.

### Modified Capabilities

- `agents/turn`: adds a requirement to report the token usage of a successful turn when the provider gives it.
- `agents/codex`: "Report successful turn completion" returns the usage counts of the completion record.
- `cli/events`: "Report lifecycle milestones" adds `durationMs` to end events and `usage` to `turn.ended`.
- `runs/gitref`: adds a requirement to store telemetry logs on `refs/loopfab/telemetry/<id>`.

## Impact

- `packages/contracts`: `Agent.run` return type, `TokenUsage`, the `Telemetry` service and its in-memory test Layer, `reportOperation` timing, `turn.ended` and other end-event data.
- `packages/adapters/agent-codex/src/outcome.ts`: keep the decoded usage and return it.
- `packages/attempt/src/session.ts`: `runAgentTurn` puts usage on `turn.ended`.
- `packages/adapters/state-gitref`: `makeGitTelemetry(repository)`.
- `apps/cli`: a telemetry recorder wrapped around the `EventReporter` in `output.ts`, the save at the end of each recorded command, and a new `stats` command in `command.ts`.
- Tests that stub `Agent.run` or assert end-event data change. No record, event or config schema version changes; old run records stay readable.
