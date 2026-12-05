# Proposal

## Why

The build station needs a concrete implementation of the existing `Agent` contract. The Codex adapter can run one turn in the prepared microVM without giving the station provider, process, or output-parsing responsibilities.

## What Changes

- Add `@loopfab/agent-codex`, which binds `Agent` to the Codex CLI in a caller-provided microVM and runs a single noninteractive turn in `/work`.
- Interpret Codex JSONL and its process exit as an `Agent` outcome, including the recorded gateway limit failure. Bound the turn and preserve caller interruption.
- Provide a pinned non-root Codex base image. Callers may extend it or supply their own compatible image by digest.
- Leave VM creation and network policy with the caller. No session resume, adapter-level retries, MCP integration, Git handoff, build station, or CLI wiring in this change.

## Capabilities

### New Capabilities

- `agents/codex`: Execute and classify a Codex CLI turn in a prepared microVM and provide a compatible base image.

### Modified Capabilities

None. The adapter consumes the existing Agent and sandbox contracts.

## Impact

- New `packages/adapters/agent-codex/` workspace package and `images/agent-codex/` image sources.
- Runtime dependencies on `@loopfab/contracts`, `@loopfab/sandbox`, and the workspace Effect version. No host Codex installation, provider SDK, or new third-party workspace dependency.
- Rust CLI protocol compatibility is tied to the image's pinned Codex version and verified with sanitized event fixtures and an opt-in real microVM smoke test.
