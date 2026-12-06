# Add a repair loop

## Why

A build ends at the first failing check, even when the failure output would tell the agent exactly what to fix. Codex can continue a recorded session, so a failed check can go back to the same conversation and workspace for another attempt.

## What Changes

- An Agent binding keeps one conversation: each later `run` on the same binding continues it.
- The Codex adapter records the session and resumes it with `codex exec resume <thread-id>` on later turns. It no longer runs with `--ephemeral`.
- The build station keeps the agent VM for the whole run. When a check fails, it sends the check result back to the agent and runs a new attempt, up to `maxRepairs` repairs. Every attempt is validated and checked in a fresh VM as before.
- Outcomes list every check that ran, in order.
- `loopfab run` gains `--max-repairs` (default 2) and writes each check's output to the report.

## Capabilities

- Modified: `agents/turn`, `agents/codex`, `stations/build`, `cli/run`

## Impact

- `packages/contracts`, `packages/adapters/agent-codex`, `packages/stations/build`, `apps/cli`.
- No new dependencies.
