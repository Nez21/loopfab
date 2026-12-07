# Tasks

## 1. Agent transcript

- [x] 1.1 Add the optional transcript sink and typed event reporting contract in `packages/contracts/src`. Verify existing callers and fake agents still typecheck with no reporter.
- [x] 1.2 Map supported Codex items in `packages/adapters/agent-codex/src/index.ts` and `outcome.ts`. Extend the adapter tests to observe a message and command result before exit, cover split records and unsupported items, and preserve terminal failure and interruption cases.

## 2. Lifecycle and durable state

- [x] 2.1 Instrument shared turn, check, save, and publication paths in `packages/attempt/src/session.ts`, `check.ts` and `record.ts`. Test that failed saves and branch updates do not emit success events and that a saved event identifies the committed run and retained checkpoint.
- [x] 2.2 Instrument direct spec and review turns, framework and archive checks, interview questions, and review groups in the station files described in the design. Exercise parallel groups, repeated turns in one VM, failed checks and handled interruption with station fakes.
- [x] 2.3 Connect the reporter to standalone stage invocations in `apps/cli/src/command.ts` and the dispatch and save paths in `apps/cli/src/workflow-run.ts`. Verify stage boundaries and state references for standalone runs, workflow pauses, resumes and archive steps.

## 3. CLI output and examples

- [x] 3.1 Add rendering and output selection in `apps/cli/src`, wire terminal handling through `ask.ts` and `main.ts` as needed, and use the same managed-secret protection for both modes. Test source labels, sequence and valid JSONL with multiline text and parallel events, literal managed secrets in transcript and summaries, and bounded behavior when output closes.
- [x] 3.2 Exercise all four command entry points with their existing CLI fixtures. Cover early delivery, handled failures, review preview, stdout purity, terminal and file-based answers, and unchanged exit codes.
- [x] 3.3 Add `examples/agent-events.md` with human and JSON invocations, the event names and version 1 envelope, and an example of acting on a saved revision in CI. Document the repository content exposure and add an Unreleased entry in `CHANGELOG.md`. Check that examples use the implemented flags and field names.

## 4. Integration verification

- [x] 4.1 Verify with a CLI integration fixture that a piped consumer observes `turn.ended` before the stage finishes and can resolve the reported Git refs at `run.state.saved` before command exit.
- [x] 4.2 Run the narrow tests for the affected packages, then `pnpm check`. Verify the OpenSpec change with `openspec validate agent-events --strict`.
