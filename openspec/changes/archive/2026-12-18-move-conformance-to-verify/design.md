## Context

Review runs conformance as a `review-conformance` turn in a fresh VM. Head is checked out read-only at `/work`, and the diff and file list are in `/tmp/loopfab-review-input`. The turn writes `/tmp/loopfab-conformance.json`. Findings that quote code are kept only when the quote is found at head. The machinery lives in `packages/stations/review/src/turn.ts` (`prepareWorkspace`, `prepareInput`, `agentTurn`) and `finding.ts` (`anchorQuote`, `locateQuote`). Stations may depend only on libraries, so verify can't import it from review.

## Goals / Non-Goals

**Goals:** every spec check in verify; conformance sees the scenario results; serious findings feed the repair loop.

**Non-goals:** changing the adapter's conformance guidance, the report format, or the review effort tiers.

## Decisions

1. **Shared report turn in `@loopfab/attempt`.** `prepareHeadWorkspace`, `prepareTurnInput`, `reportTurn` and `locateQuote` move into the library. Review keeps `anchorQuote` over added ranges by calling the shared helper. The stage failure operations become `create-report-vm`, `stop-report-processes` and `export-report`.
2. **Inputs.** The input folder is mounted at `/tmp/loopfab-verify-input`. It holds `diff.patch` (base to head; empty when it is over 1 MiB, with a note in the prompt), `files.json` and `scenarios.json` (token, capability, requirement, scenario and verdict for each plan item). The turn's label is `verify-conformance`.
3. **When it runs.** After the base, head and regression runs of the final attempt, and on a frozen rerun after the head run. It doesn't run when the outcome is `blocked`, `plan-disputed`, `invalid-candidate`, `agent-error` or quota, or when the change folder is missing at head.
4. **Outcome.** A `critical` or `high` finding makes the outcome `failed` even when every scenario passes. Lower findings are reported only. A missing report or a failed agent turn is recorded as `not-checked` and doesn't change the outcome. This keeps one flaky turn from blocking a build whose tests pass.
5. **Resume.** The result is saved in the round. Quota pauses the run. On a rerun, a round that already has a result skips the turn; otherwise the turn runs again after the recorded test results.
6. **Failing count.** `failingOf` adds the `critical` and `high` conformance findings, so a repair that leaves them in place stalls.
7. **Old records.** The review journal keeps `conformance` as an optional key it ignores, because strict decoding would otherwise refuse old records.

## Risks / Trade-offs

- A noisy `high` finding can fail a verify whose tests pass. The repair cap (`maxRuns: 2`) and `stalled` bound the cost, and the builder sees the finding text in its feedback.
- Every frozen rerun now has one agent turn. That is the cost of checking each repair against the spec.
- `fix` runs lose conformance. They are built from issues, not spec changes, so there is usually no change folder to check.
