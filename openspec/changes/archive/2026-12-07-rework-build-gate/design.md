## Context

`protect-check-tests` made tests present in the base protected inputs so an agent could not weaken the check that judges it. `repair-changed-tests` softened that with a repair turn asking the agent to restore the tests. Both get in the way of ordinary work. The check is still trusted because its command and configuration stay protected, and the review step reads every test change.

## Goals / Non-Goals

**Goals:** let builds change tests; keep test edits visible; never lose a captured candidate.

**Non-Goals:** reverting protected paths automatically; keeping spec or archive candidates; pruning candidate refs.

## Decisions

- **Changed tests are reported, not gated.** Intake still classifies paths with the test patterns and returns `changedTests`: existing test paths whose blob or mode changed or that were removed. The outcome carries the list of the last validated candidate, empty when none was validated.
- **Candidate refs are keyed by commit.** After the bundle is fetched into the scratch source, its commit is fetched into the host repository as `refs/loopfab/candidates/build/<id>/<commit>`. Keying by commit makes the step idempotent across resumes and avoids collisions when a run is deleted and started again. The order lives in `progress.json` as `candidates: [{commit, changedTests}]`.
- **The outcome names the last candidate.** `BuildOutcome.candidates` lists the run's candidates like `checks`; the CLI prints the ref of the last one for every outcome except `published`, where the branch already holds the work.
- **Review guidance is one prompt line.** Reviewers are asked to report weakened assertions or removed cases in changed tests as `test` findings; no new turn or report field.

## Risks / Trade-offs

- An agent can weaken a test to pass the check. Mitigated by the review step and the listed changed tests; accepted.
- Candidate refs accumulate. They are cheap and the user can delete them with `git update-ref -d`.
