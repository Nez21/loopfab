# Tasks

## 1. Agent

- [x] 1.1 State in the Agent contract that later runs on a binding continue its conversation. Verify contracts tests still pass.
- [x] 1.2 Record the Codex thread id and resume it on later turns; drop `--ephemeral`. Verify with unit tests for first turn, resume, a failed first turn, a mismatched or invalid thread id, and with the opt-in smoke running two real turns.

## 2. Build station

- [x] 2.1 Keep one agent VM and binding per run, give each attempt its own scratch source, and repair failed checks up to `maxRepairs`. Verify with unit tests for a repair that passes, repairs that run out, quota during a repair, and no repair when `maxRepairs` is 0.
- [x] 2.2 Report every check in the outcome. Verify the build smoke still passes.

## 3. CLI

- [x] 3.1 Add `--max-repairs` and write each check's output to the report. Verify with unit tests and the opt-in CLI smoke.

## 4. Wrap-up

- [x] 4.1 Update package `AGENTS.md` files, run `openspec validate add-repair-loop --strict` and `pnpm check`.
