## 1. Build station

- [x] 1.1 Add `revision` to `BuildInput` and publish by moving the branch from the base when set. Verify with build tests: a revision moves the branch, a moved branch is `branch-conflict`, a normal build still creates the branch.

## 2. Workflow

- [x] 2.1 Accept `{ stage: review }` steps and `feedback` on build steps in the workflow config; update the built-ins. Verify with workflow config tests.
- [x] 2.2 Run review steps and feedback build steps in `loopfab run`, record findings feedback, print review results. Verify with workflow-run tests: review clean archives, findings fix and re-review, incomplete archives, quota pauses and resumes, no build stops, feedback build prompt and revision input, bad rules fail the step.
- [x] 2.3 Extend the real feature workflow smoke to pass through the review step.

## 3. Wrap up

- [x] 3.1 Update `examples/full`, AGENTS.md and CHANGELOG, validate, run `pnpm check`.
