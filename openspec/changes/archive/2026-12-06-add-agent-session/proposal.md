# Add agent session save and restore

## Why

A run that pauses on quota or stops on a crash loses the agent's conversation with its VM. To continue a run later in a new VM, a stage needs to take the conversation out of the agent and put it back into a fresh binding.

## What Changes

- The `Agent` service gains `save`, which returns the bound conversation as files, and `restore`, which loads such files into a fresh binding so the next `run` continues that conversation.
- `@loopfab/agent-codex` saves the Codex rollout file for the recorded thread and restores it under `$CODEX_HOME/sessions`, then resumes that thread.
- `makeAgentFake` in `@loopfab/contracts/testing` accepts optional `save` and `restore`.

## Capabilities

### Modified Capabilities

- `agents/turn`: save and restore the conversation.
- `agents/codex`: the session is the thread's rollout file.

## Impact

- `packages/contracts`, `packages/adapters/agent-codex`.
- No new dependencies.
