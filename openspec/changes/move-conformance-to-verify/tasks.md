## 1. Shared report turn

- [ ] 1.1 Move `prepareWorkspace`, `prepareInput`, `agentTurn` and `locateQuote` into `@loopfab/attempt` as `prepareHeadWorkspace`, `prepareTurnInput`, `reportTurn` and `locateQuote`, with the guest input path as a parameter.
- [ ] 1.2 Make review use them; keep its tests passing.

## 2. Review

- [ ] 2.1 Remove the conformance turn, the `conformance` input and the conformance findings from aggregation and the judge; keep the spec folder in the judge and aggregation prompts.
- [ ] 2.2 Keep `conformance` as an ignored optional key in the review journal.
- [ ] 2.3 Update review tests.

## 3. Verify

- [ ] 3.1 Add `conformance.ts` (report schema, prompt with scenario verdicts, quote locating, sorting).
- [ ] 3.2 Add `conformance: Option<SpecConformance>` to the verify input; run the turn after the tests on the attempt path and on a frozen rerun.
- [ ] 3.3 Record the result in the round and the outcome; a `critical` or `high` finding fails verify; skip on resume when recorded; quota pauses.
- [ ] 3.4 Station tests: findings fail, low findings report only, not-checked, no change folder, frozen rerun, quota resume.

## 4. CLI

- [ ] 4.1 Pass the adapter's conformance description to verify in `loopfab verify` and workflow verify steps; stop passing it to review.
- [ ] 4.2 Print conformance findings in `loopfab verify` and status; add them to failed-verify feedback.
- [ ] 4.3 Count `critical` and `high` conformance findings in the workflow failing count.
- [ ] 4.4 Remove conformance printing and feedback from review output.
- [ ] 4.5 CLI and workflow tests.

## 5. Docs

- [ ] 5.1 CHANGELOG (breaking) and package `AGENTS.md` files.
