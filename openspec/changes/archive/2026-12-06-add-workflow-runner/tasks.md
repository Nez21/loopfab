## 1. Configuration

- [x] 1.1 Add the workflow schema, its validation and the built-in `feature` and `fix` workflows. Verify with config tests for each refusal and for overriding a built-in.

## 2. Runner

- [x] 2.1 Record workflows and run steps with routing, step namespaces, bases, feedback and the step budget. Verify with CLI tests using fake stations: feature done, revise loop, budget exhausted, unrouted outcome stops, quota pause and resume, questions with answers, stage failure retried on rerun, refused reruns.
- [x] 2.2 Add `loopfab run <workflow> <issue>` and workflow status output. Verify the exit codes and the `status` list and detail.
- [x] 2.3 Run the `feature` workflow against a real model in the opt-in CLI smoke.

## 3. Wrap up

- [x] 3.1 Update AGENTS.md and CHANGELOG, validate the change and run `pnpm check`.
