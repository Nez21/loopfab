## Why

Review now checks two different things: code quality, and whether the code does what the spec change says. The second is a question about the spec, and verify already owns everything else about the spec: the scenarios, the acceptance tests, disputes and regressions. Moving conformance into verify puts every spec check in one stage. It also lets conformance see the scenario results, so it can spend its turn on what tests can't show: unfinished tasks, design decisions that weren't followed, and parts of the change that don't fit together.

## What Changes

- **BREAKING** Review no longer checks conformance. Its outcome counts only code findings, and the judge and aggregation turns no longer get conformance findings. Review still names the spec change folder in its judge and aggregation prompts, for context.
- Verify runs one read-only conformance turn after the tests on every run, including a frozen rerun, when the change folder is at head. Its prompt includes the scenario verdicts of that run.
- A `critical` or `high` conformance finding makes verify end `failed`. `medium` and `low` findings are reported but don't change the outcome.
- A conformance turn that writes no valid report, or whose agent fails, is recorded as not checked and leaves the outcome to the tests. Quota pauses verify.
- `loopfab verify` and `loopfab status` print conformance findings. The feedback of a failed verify lists them, and the workflow's failing count includes the `critical` and `high` ones.
- `loopfab review` and review feedback no longer list conformance findings.
- The read-only report turn and quote matching move from `@loopfab/review` into `@loopfab/attempt`, so both stations share them.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `stations/verify`: checks conformance after the tests; serious findings fail verify.
- `stations/review`: no conformance turn; aggregation and judging cover code findings only.
- `cli/verify`: prints conformance findings.
- `cli/review`: no conformance section.
- `cli/workflow`: conformance findings go to the build through verify feedback and count toward `stalled`.

## Impact

- `packages/attempt`: a shared read-only report turn and quote matching.
- `packages/stations/review`: conformance removed; `turn.ts` and `finding.ts` use the shared code.
- `packages/stations/verify`: a conformance module, the station, the journal and the outcome.
- `apps/cli`: `verify.ts`, `review.ts`, `workflow-run.ts` and `status`/`stage` output.
- Old review records that hold a conformance result still decode; the result is ignored.
- The `fix` workflow and standalone `loopfab review` no longer check conformance.
- CHANGELOG (breaking).
