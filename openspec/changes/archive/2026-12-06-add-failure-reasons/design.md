# Design: add failure reasons

## Context

The contracts forbid exposing prompts, transcripts, credentials and raw provider payloads. Diagnostics therefore have to come from facts the adapter and station already know, not from model output.

## Goals / Non-Goals

- Goal: tell configuration, runtime, timeout, protocol, turn and exit failures apart, and see why a host Git step failed.
- Non-goal: surfacing Codex's `turn.failed` message. It can echo a provider payload; the reason `turn-failed` plus the exit code is enough to decide what to look at next.

## Decisions

- Reasons are `configuration`, `runtime`, `timeout`, `protocol`, `turn-failed` and `exit`. They describe what happened to the turn, not which provider ran it.
- `exitCode` is optional because timeouts, configuration and runtime failures may have no exit.
- `BuildFailure.detail` comes from host Git stderr, Node errors, or sandbox error messages, which the sandbox already scrubs of secrets. Guest-influenced text can reach it (paths in fsck errors, guest Git stderr), so control characters other than newline and tab are replaced and only the last 2,000 characters are kept, where Git puts its `fatal:` line.

## Risks / Trade-offs

- `detail` can contain candidate file names. They are already visible to the user in the published branch, and they are sanitized before display.

## Migration Plan

None; there are no persisted outcomes yet.
