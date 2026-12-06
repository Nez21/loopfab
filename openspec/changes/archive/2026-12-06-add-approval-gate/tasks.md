## 1. Configuration

- [x] 1.1 Add the approval gate step to the workflow schema and its validation. Verify with workflow tests for gate routes, a gate as start, and `feedback` on a gate.

## 2. Runner

- [x] 2.1 Run gates: wait with exit 6, decide from a terminal answer or `--answers`, record the decision and commit, set rejection feedback, and keep gates out of the step budget. Verify with CLI tests using fake stations: approve continues, reject revises, blank reply keeps waiting, nothing to approve stops, budget unaffected.
- [x] 2.2 Show gates in the `run` output and in `status`. Verify the exit code and status lines.

## 3. Wrap up

- [x] 3.1 Update AGENTS.md and CHANGELOG, validate the change and run `pnpm check`.
