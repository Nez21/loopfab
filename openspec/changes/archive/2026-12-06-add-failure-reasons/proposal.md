# Proposal: add failure reasons

## Why

A failed run reports `agent-error` or `BuildFailure{phase, operation}` and nothing else. `AgentError` has no fields, and host Git's exit code and error output are discarded, so a bad gateway key, a stalled turn and a malformed Codex record look identical.

## What Changes

- `AgentError` carries a provider-neutral `reason` and, when a process exited, its `exitCode`.
- The Codex adapter maps each failure path to one reason.
- The build station's `agent-error` outcome carries the same reason and exit code.
- `BuildFailure` carries the exit code and a sanitized, capped `detail` taken from host Git's error output or from the underlying sandbox or file-system error message.

## Capabilities

- `agents/turn`: typed failures gain a reason.
- `agents/codex`: failure paths map to reasons.
- `stations/build`: outcomes and failures carry diagnostics.

## Impact

`@loopfab/contracts`, `@loopfab/agent-codex` and `@loopfab/build`. Callers constructing `AgentError` must pass a reason.
