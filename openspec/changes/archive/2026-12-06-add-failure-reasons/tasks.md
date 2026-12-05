# Tasks

## 1. Contract

- [x] 1.1 Add `reason` and optional `exitCode` to `AgentError`. Verify contract tests construct and match each reason.

## 2. Codex adapter

- [x] 2.1 Map invalid options, runtime failures, the deadline, malformed or incomplete protocol, `turn.failed`, and unexpected exits to their reasons. Verify each path in the outcome and agent tests.

## 3. Build station

- [x] 3.1 Carry the agent failure reason and exit code into the `agent-error` outcome. Verify with the Agent fake.
- [x] 3.2 Add `exitCode` and sanitized, capped `detail` to `BuildFailure` from host Git, Node and sandbox errors. Verify a failing Git step reports its exit code and `fatal:` line, and that control characters are removed.
- [x] 3.3 Run strict OpenSpec validation and `pnpm check`.
