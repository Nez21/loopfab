## 1. Contracts

- [x] 1.1 In `packages/contracts/src/agent.ts`, add `TokenUsage` (`input`, `cachedInput`, `output`, `reasoningOutput`, optional `cacheWriteInput`) and make `Agent.run` succeed with `{ usage?: TokenUsage }`. Update every stub of `Agent.run` in tests and `testing.ts`. Verify: `pnpm check` type-checks the workspace.
- [x] 1.2 In `packages/contracts/src/events.ts`, make `reportOperation` measure the operation with `Clock` and add `durationMs` to the end event, and add optional `usage` to `turn.ended` data. Verify: a contracts test under `TestClock` sees `durationMs` on a success, a failure and an interruption.
- [x] 1.3 Add the `Telemetry` service (`append`, `read`, `list`, `TelemetryError`) with an in-memory test Layer in `testing.ts`. Refuse an invalid work item ID or an entry with a newline. Verify: contracts tests for two appends, no log, listing and both refusals.

## 2. Adapters and attempt

- [x] 2.1 In `packages/adapters/agent-codex/src/outcome.ts`, keep the decoded `usage` of the completion record and return it from the turn. Verify: an outcome test with the spec's counts and no `cache_write_input_tokens` returns four counts; the existing split-chunk and nonzero-exit tests still pass.
- [x] 2.2 In `packages/attempt/src/session.ts`, put the turn's usage on `turn.ended`. Verify: a session test sees `usage` on a successful `turn.ended` and none on quota.
- [x] 2.3 In `packages/adapters/state-gitref`, add `makeGitTelemetry(repository)`: one commit per append on `refs/loopfab/telemetry/<id>` with `telemetry.jsonl`, compare-and-swap with up to 5 retries, host Git without hooks or global config. Verify: tests for log history, a lost race (move the ref between read and update), two concurrent appends, `list` times, and that `makeGitRunState` lists no runs.

## 3. CLI recording

- [x] 3.1 In `apps/cli`, add the telemetry entry schema and a recorder that wraps the `EventReporter` in `output.ts`, folding `turn.started`, `turn.ended` and `check.ended` with their stage, step and turn label. Add the CLI-only note cell that preflight fills with base and config digest (`<base>:.loopfab/config.yaml` blob ID or null) and the workflow runner fills with the workflow name. Verify: unit tests for a repaired build (two turns, two checks), parallel reviewer turns and a base without config.
- [x] 3.2 Save the entry once per invocation in an uninterruptible finalizer after `command.ended`, only when a stage started, and warn on stderr without changing the exit code when the append fails. Verify: `command-events.test.ts` or a new test covers a finished `run feature`, a quota pause then rerun (two entries), a refused issue (no entry), an interrupted turn, a failing telemetry Layer (exit 0, one warning, JSON stdout still valid), and that no entry text contains the prompt or a command line.

## 4. Stats command

- [x] 4.1 Add `loopfab stats` to `command.ts`: list work items latest first with invocations, turns, token totals, turn time, invocation time and latest exit code; print `no telemetry recorded` when empty; exit 2 outside Git. Verify: `stats.test.ts` cases for two work items and none.
- [x] 4.2 Add `loopfab stats <id>` with per-invocation lines, per stage and step totals, overall totals, models and config digests, `?` for missing usage, and exit 1 with `no telemetry recorded for <id>`. Add `--json` to print stored entries as JSON Lines. Verify: `stats.test.ts` cases for a run with a repair, an unknown ID, turns without usage and `--json` with three entries.
- [x] 4.3 Run `pnpm check` on the whole workspace. Verify: it exits 0.

## 5. Docs

- [x] 5.1 Add an entry under `## Unreleased` in `CHANGELOG.md` for telemetry refs, `durationMs` and `usage` on events, and `loopfab stats`. Verify: the entry names `refs/loopfab/telemetry/<id>` and says no prompts or output are stored.
- [x] 5.2 Describe the Telemetry port, the recorder and `stats` in `apps/cli/AGENTS.md` and the package `AGENTS.md` files that list ports or events. Verify: the docs name `refs/loopfab/telemetry/` and that stations emit no telemetry themselves.
