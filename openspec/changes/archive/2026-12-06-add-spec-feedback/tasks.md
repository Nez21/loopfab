## 1. Port and adapter

- [x] 1.1 Add `Spec.revise` to the contract and the fake. Verify with the contract tests.
- [x] 1.2 Add the OpenSpec revision prompt. Verify with adapter tests that it names the directory, the feedback, the issue and EGM resolve.

## 2. Station

- [x] 2.1 Let `publishTree` update a branch from an expected commit. Verify with tests for an update, a moved branch and a missing branch.
- [x] 2.2 Add `SpecInput.feedback`, revision validation, the revision prompt, branch update and the feedback digest. Verify with station tests for a published revision, a base without the draft, a mismatched directory, empty and oversized feedback, a moved branch, unchanged drafts and resuming with other feedback.

## 3. Wrap up

- [x] 3.1 Update AGENTS.md files, validate the change and run `pnpm check`.
