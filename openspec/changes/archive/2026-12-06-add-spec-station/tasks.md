# Tasks

## 1. Shared attempt library

- [x] 1.1 Move scratch Git, session, capture, intake, check, publish and record helpers into `@loopfab/attempt` and rename `BuildFailure` to `StageFailure`. Verify with the unchanged build and CLI tests and `pnpm check`.

## 2. Spec station

- [x] 2.1 Add `@loopfab/spec` with `runSpec`: draft, check through the `Spec` port, repair, publish the draft directory, record and resume. Verify with station tests using the spec, agent, sandbox and run-state fakes.
- [x] 2.2 Add the questions protocol: read and validate the questions file, pause with questions, resume with answers, bound the rounds, correct a malformed file once. Verify with station tests.
- [x] 2.3 Run a real interview and draft with a deterministic agent in real VMs in an opt-in smoke test. The OpenSpec adapter has its own smoke; both meet in the `add-spec-cli` smoke because a station may not import an adapter.
- [x] 2.4 Run `openspec validate add-spec-station --strict` and `pnpm check`.
