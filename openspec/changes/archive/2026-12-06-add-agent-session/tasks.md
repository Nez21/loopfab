# Tasks

## 1. Contract

- [x] 1.1 Add `AgentSession`, `Agent.save` and `Agent.restore`, and optional `save`/`restore` to `makeAgentFake`. Verify with contract tests.

## 2. Codex adapter

- [x] 2.1 Save the recorded thread's rollout file and restore it into a fresh binding. Verify with unit tests for no thread, one file, missing or extra files, oversize files, invalid paths, restore into a used binding, and a restored binding resuming the thread.
- [x] 2.2 Extend the opt-in smoke test to save a session in one VM and resume it in another.
- [x] 2.3 Run `openspec validate add-agent-session --strict` and `pnpm check`.
