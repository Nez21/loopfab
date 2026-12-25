# Design

## Context

`decodeCompletion` in `packages/adapters/agent-codex/src/outcome.ts` decodes the `usage` of Codex's `turn.completed` record and drops it, and `Agent.run` in `packages/contracts/src/agent.ts` returns `void`. `runAgentTurn` in `packages/attempt/src/session.ts` is the only caller of `agent.run`. Stage, turn, check and review group events all go through `reportOperation` in `packages/contracts/src/events.ts`, which emits the start event and the end event with an `EventResult`. `streamOutput` in `apps/cli/src/output.ts` builds the one `EventReporter` of an invocation and emits `command.ended`. `preflight.ts` resolves the base commit and loads the config from it before any stage starts. Run state lives on `refs/loopfab/runs/<stage>/<id>`, and the run record holds only status, base, workflow name and steps.

## Goals / Non-Goals

**Goals:**

- Keep usage, timing and outcome per turn and per check after the command ends, in the repository, next to run state.
- Build the entry from the events the stations already emit, so stations need no telemetry code.

**Non-Goals:**

- Cost in money. Prices change and depend on the account; tokens are the stable unit.
- Per-stage models. Until M10 there is one model per invocation, recorded once.
- Pushing telemetry refs, pruning them, or any retention policy.
- Recording prompts or transcripts for later replay. Benchmarks (M14) will rerun tasks instead.

## Decisions

- **`Agent.run` returns `{ usage?: TokenUsage }`.** `TokenUsage` is `{ input, cachedInput, output, reasoningOutput, cacheWriteInput? }` in contracts. A struct leaves room for later fields without another signature change. Returning usage beats emitting it as a transcript item, because the transcript sink is optional and a test agent should not need to fake a stream to report usage. Quota, timeout and agent errors carry no usage: Codex reports it only on completion.
- **`reportOperation` measures time with `Clock` and adds `durationMs` to every end event.** One change covers stage, turn, check and review group events, and tests control time through `TestClock`. `turn.ended` takes `usage` from the result function of `runAgentTurn`. The event `version` stays 1 because nothing is released.
- **A recorder wraps the invocation's `EventReporter`.** `streamOutput` builds the printing reporter; the recorder passes each event through and folds `turn.ended` and `check.ended`, with their `EventSource` stage, step and turn label, into the entry. Turn start times come from `turn.started`. Stations and the workflow runner stay unaware of telemetry, and parallel reviewer turns are kept apart by their source `turn` ID.
- **Preflight notes the base and config digest for the recorder.** A CLI-only `Context.Reference` holds a mutable cell, set by `streamOutput`. Preflight writes `base` and the config digest after it resolves them, and the workflow runner writes the workflow name. The digest is `git rev-parse <base>:.loopfab/config.yaml`, the blob ID, or null when the file is absent. It is cheaper than hashing the decoded config and names the exact file a later reader can `git show`.
- **The entry is saved once, at the end, after `command.ended`.** `streamOutput` appends it in an uninterruptible finalizer when the cell has a work item and at least one stage started. Saving once avoids a ref update per turn. An interrupted command still saves what ran, because the finalizer runs on interruption. A save failure prints one stderr warning and leaves the exit code alone, since telemetry must never turn a published build into a failure.
- **`Telemetry` is its own port, not part of `RunState`.** `RunState` is per stage and keyed by run revision with compare-and-swap on whole records. A work item's telemetry spans all stages and is append-only, so `append(id, line)`, `read(id)` and `list()` fit it better. The Git adapter `makeGitTelemetry(repository)` keeps one commit per append on `refs/loopfab/telemetry/<id>`, with `telemetry.jsonl` in its tree, and moves the ref with `update-ref <ref> <new> <old>`, retrying up to 5 times from the new head. A commit per append gives a history and an author time for `list` without another file. `@loopfab/contracts` also gets an in-memory Layer for tests.
- **The CLI owns the entry format.** The port stores opaque lines; the CLI encodes entries with an Effect Schema and `stats` decodes them, skipping lines it cannot decode with a warning. Entries carry no version field: until release the format changes freely, and `stats` reads only the current form.
- **`loopfab stats` is a new subcommand.** It needs no VM, config or agent, only the repository. Totals add the turns that reported usage and show `?` when none did, so missing usage never reads as zero tokens.

## Risks / Trade-offs

- [Telemetry refs grow without bound] → One small commit per invocation. Pruning can come later as `stats --prune`; refs live outside `refs/heads`, so they are not pushed by default.
- [Codex changes its `usage` field names] → `decodeCompletion` already decodes usage; an unknown shape fails the decode as today and no counts are recorded.
- [A process killed with SIGKILL saves nothing] → The finalizer cannot run. Run state still allows a rerun, and the rerun records its own entry.
- [Turn and check events from a stage the recorder did not see start] → Every recorded item carries its own stage and step from `EventSource`, so the entry does not depend on stage events.
