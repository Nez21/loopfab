## 1. Verify station

- [ ] 1.1 List earlier acceptance files on head: files under the acceptance paths that the candidate didn't add
- [ ] 1.2 Run them in a `verify-regression` VM on head after the head run, also on a frozen rerun
- [ ] 1.3 Regressions: failed or errored tokens not in the plan; any makes the outcome `failed`; an unreadable run blocks a passing or inconclusive outcome
- [ ] 1.4 Store regressions in the round and the outcome
- [ ] 1.5 Tests: regression found, plan token skipped, no earlier files runs no VM, unreadable run, frozen rerun

## 2. CLI

- [ ] 2.1 Print `[regression] <token>` with the message, and count regressions in the summary
- [ ] 2.2 Add regressions to the workflow feedback
- [ ] 2.3 Tests

## 3. Docs

- [ ] 3.1 CHANGELOG entry
