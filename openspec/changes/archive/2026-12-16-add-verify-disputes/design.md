## Context

Verify writes and freezes acceptance tests once per plan, then reruns them on each new build. The builder of a repair build sees the failed scenarios and failure messages but not the tests. The research report "Verification kinds for agent built code" proposes a dispute protocol: the builder disputes with a quote from the scenario, a fresh judge sees the scenario, the test and the output, and decides between a wrong test, wrong code and an unclear spec, defaulting to wrong code.

## Decisions

- **A file, removed before publishing.** Agents return work as files. `.loopfab-build/disputes.md` is stripped like an ignored addition, so it never reaches the build branch, and its text rides along with the candidate. The build station doesn't parse it: it doesn't know the plan. Over 16 KiB ends the build `invalid-candidate`.
- **Verify parses and validates.** Verify has the plan and the previous round, so it can check the token, the quote and that the scenario actually failed. Invalid disputes are kept as `rejected`, so status shows why they were ignored, but don't block the run.
- **One ruling turn, fresh session.** One turn rules on all valid disputes, to keep cost to one agent VM. The session is new so the judge doesn't carry the test writer's reasoning. Its workspace is head, but the prompt carries everything it should judge from.
- **Default is code-wrong.** A missing ruling line, an unknown ruling or a turn that changes nothing leaves the scenario failed. Quota and agent errors end verify the same way as in other turns.
- **spec-ambiguous wins.** If any dispute is `spec-ambiguous`, verify ends `plan-disputed` without running tests, because a new spec changes the plan anyway. `feature` sends it to `clarify` (a spec step with `feedback: true`, `maxRuns: 1`), then to `build`, so the build, plan and tests all follow the clarified spec.
- **test-wrong reuses the frozen tests as a start.** Verify commits head plus the frozen files and opens the verify agent on that commit, with a prompt naming the scenarios and the ruling reasons. The candidate then counts as new tests: base and head runs, repairs, and publishing on `loopfab/verify/<id>`.
- **Only on a frozen rerun.** Disputes need a previous round to dispute. A run that writes new tests ignores them.

## Risks

- A builder may dispute to escape a hard fix. The quote check, the fresh judge and the code-wrong default limit this, and `stalled` still ends a loop that makes no progress.
- The judge's workspace holds the head code, so it can read beyond the prompt. That's accepted: it has no network beyond the model and no way to change the tests.
