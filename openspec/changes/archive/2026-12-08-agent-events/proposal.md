# Proposal

## Why

Long Loopfab turns can run for minutes without visible progress. Operators need to see what the agent is doing, and CI consumers need to distinguish a finished turn from a saved state they can persist.

## What Changes

- Stream agent messages, commands and results alongside Loopfab lifecycle events from `spec`, `build`, `review` and `run`.
- Keep readable terminal output as the default and add `--json` for a live JSON Lines stream.
- Identify the stage, step and VM where applicable, and report saved run and checkpoint refs after the save succeeds.
- Redact Loopfab-managed secrets in both modes and document that free-form transcript text can disclose repository content.

## Capabilities

### New Capabilities

- `cli/events` covers the human and machine event streams, correlation, and lifecycle semantics.

### Modified Capabilities

- `agents/codex` adds opt-in transcript delivery alongside existing outcome handling.

## Impact

The provider-neutral contracts, Codex adapter, stations and CLI gain event reporting. The CLI examples document the switch and log exposure, and the changelog records the feature. Existing run state and checkpoint formats are reused.
