## Why

When verify fails, the repair build has only one way to answer: change the code until the frozen test passes. If the test misreads the scenario, or the scenario itself can be read two ways, the builder either bends the code to a wrong test or burns repair runs until the workflow stalls. The builder needs a way to say "this test is wrong", and someone other than the builder or the test writer needs to decide.

## What Changes

- A build may add `.loopfab-build/disputes.md`, with lines `- [sc:xxxxxxxx] "<quote from the scenario>" <reason>`. The build station takes the file out of the published tree and records its text with the build.
- The workflow passes the latest build's disputes to the next verify step, and the verify feedback tells the builder how to dispute.
- On a frozen rerun, verify checks each dispute: its scenario failed in the previous round, the quote is in the scenario text, and the reason is 1–500 characters. Invalid disputes are recorded as `rejected` and change nothing.
- Valid disputes go to one turn of a fresh verify agent session that sees only each scenario, the frozen test source naming its token and the last failure message. The agent writes `.loopfab-verify/rulings.md` with `test-wrong`, `code-wrong` or `spec-ambiguous` per scenario. Anything missing or unreadable is `code-wrong`.
- `spec-ambiguous` ends verify as `plan-disputed`. `feature` routes it to a new `clarify` spec step with feedback, run at most once, that leads back to the build.
- `test-wrong` stops the frozen tests from being reused: the verify agent continues from head plus the frozen tests and rewrites the named tests, and the candidate goes through the usual base and head runs.
- `loopfab verify` and `loopfab status` print each dispute with its ruling and reason.

Out of scope: disputes from `loopfab build` outside a workflow, disputes about regressions, and disputes on the first verify run of a plan.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `stations/build`: takes the disputes file out of the candidate.
- `stations/verify`: checks disputes, rules on them in a fresh turn, and acts on the rulings.
- `cli/workflow`: passes disputes to verify, tells the builder how to dispute, and routes `plan-disputed`.
- `cli/verify`: prints disputes.

## Impact

- `packages/stations/build`: `intake.ts`, `model.ts`, `journal.ts`, `index.ts` and tests.
- `packages/stations/verify`: a new `dispute.ts`, `station.ts`, `prompt.ts`, `journal.ts`, `model.ts` and tests.
- `apps/cli`: `workflow.ts`, `workflow-run.ts`, `verify.ts`, `summary.ts` and tests.
- CHANGELOG.
