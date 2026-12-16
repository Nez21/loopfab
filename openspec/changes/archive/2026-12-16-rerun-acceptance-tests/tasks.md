## 1. Verify station

- [x] 1.1 List earlier acceptance files on head: files under the acceptance paths that the candidate didn't add
- [x] 1.2 Run them in a `verify-regression` VM on head after the head run, also on a frozen rerun
- [x] 1.3 Regressions: failed or errored tokens not in the plan; any makes the outcome `failed`; an unreadable run blocks a passing or inconclusive outcome
- [x] 1.4 Store regressions in the round and the outcome
- [x] 1.5 Tests: regression found, plan token skipped, no earlier files runs no VM, unreadable run, frozen rerun

## 2. CLI

- [x] 2.1 Print `[regression] <token>` with the message, and count regressions in the summary
- [x] 2.2 Add regressions to the workflow feedback
- [x] 2.3 Tests

## 3. Docs

- [x] 3.1 CHANGELOG entry
