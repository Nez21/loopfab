# Design

## Context

A spike showed that copying only `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-<stamp>-<thread>.jsonl` into a fresh VM is enough for `codex exec resume <thread>` to continue the conversation. The SQLite state files are not needed.

## Goals / Non-Goals

- Goal: a stage can move a conversation between VMs without knowing the agent's file layout.
- Non-goal: saving in the middle of a turn, or merging two conversations.

## Decisions

- **A session is a map of relative paths to bytes.** The stage stores it as opaque files, so the run state store needs no agent-specific code.
- **Codex saves exactly one file.** The thread ID comes from the file name on restore, so no extra metadata is stored. The path must match `sessions/YYYY/MM/DD/rollout-<stamp>-<thread>.jsonl` with a UUID thread, and the file is capped at 64 MiB.
- **Restore only into a fresh binding.** Restoring after a turn or restoring twice fails with `configuration`, because it would silently drop a conversation.
- **Bad session files fail with `protocol`.** A stored session that does not have the expected shape is treated like malformed agent output.
- **Files go in through stdin.** Restore writes the file with `sh -c` and `cat`, passing the path as an argument, so file contents and names never reach a shell command line.

## Risks / Trade-offs

- The rollout layout is internal to Codex and can change with the pinned version. The opt-in smoke test resumes a saved session in a second VM, so an image upgrade that breaks it fails there.

## Migration Plan

None. Existing callers that never save or restore behave as before.
