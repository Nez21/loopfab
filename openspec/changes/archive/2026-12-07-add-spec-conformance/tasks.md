## 1. Spec port

- [x] 1.1 Add `SpecConformance` and `Spec.conformance(id)` to the contract and the fake. Verify with contract tests.
- [x] 1.2 Implement `conformance` in the OpenSpec adapter with guidance modelled on OpenSpec verify. Verify with adapter tests.

## 2. Review station

- [x] 2.1 Run the conformance turn when the change folder is at head, decode and locate its findings, record it, and fold it into the outcome. Verify with station tests: runs only with the folder, no folder skips, located and unlocated findings, a bad quote is dropped, a missing report is incomplete, quota pauses and resumes only the conformance turn, runs with no reviewed files, finished review returns without a VM.
- [x] 2.2 Extend the review smoke with a scripted conformance turn.

## 3. CLI

- [x] 3.1 Pass the conformance description in `loopfab review` and workflow review steps; print conformance findings in review output, status and workflow feedback. Verify with CLI tests.
- [x] 3.2 Run the real CLI review and feature workflow smokes.

## 4. Wrap up

- [x] 4.1 Update AGENTS.md files and CHANGELOG, validate, run `pnpm check`.
