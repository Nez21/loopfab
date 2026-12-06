# Design: repair loop

## Context

The station runs one agent turn, captures a single commit on the base, validates it and checks it in a fresh offline VM. The guest commit is built from the base with its own index each time, so a second capture in the same VM yields another single child of the base. The spike showed `codex exec resume` continues a session stored under `$CODEX_HOME/sessions`, and that Codex records the session even when a turn fails.

## Goals / Non-Goals

- Goals: repair a failed check in the same conversation and workspace; keep every attempt under the existing intake and check rules; record each check.
- Non-goals: repairing intake violations (`gate-changed`, `invalid-candidate`), resuming a run after the process ends, user-editable repair prompts.

## Decisions

- **Conversation state lives in the binding.** `Agent.run` keeps its signature. A binding continues its conversation on each later call, so stations stay provider-neutral. The station builds the binding once per agent VM instead of once per turn.
- **Resume by thread id, not `--last`.** The adapter reads the `thread_id` of `thread.started`, validates it as a UUID, and passes it to `codex exec resume`. A later turn that reports a different thread is a protocol failure. The id is recorded even when a turn fails, because Codex stores the session then too.
- **Only a failing check triggers a repair.** Quota, agent errors, no changes, invalid candidates and protected-input changes end the run as before.
- **Each attempt gets its own scratch source.** Every attempt seeds a fresh bare repository from the base, so candidate refs, bundles, indexes and check snapshots never collide. The agent VM keeps the source it was cloned from.
- **The repair prompt is fixed text built by the station.** It names the check command, its exit code or timeout, and the last 8 KiB of stdout and stderr. Check output comes from candidate code, which the agent already controls, so it adds no new trust.
- **Default of two repairs** in the CLI; the station requires the caller to choose.

## Risks / Trade-offs

- A run can use up to `1 + maxRepairs` agent turns and checks. The per-turn agent timeout and per-check timeout still bound each step.
- Codex's resume format is internal to Codex; the adapter's smoke test covers it for the pinned version.

## Migration Plan

None. Outcomes gain a `checks` field; existing fields keep their meaning.
