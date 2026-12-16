## Context

`loopfab/verify/<id>` holds the tests verify writes for one change, and the archive step merges them into the build branch. Earlier tests therefore sit in the head tree under `verify.acceptance.paths`. Each test names its scenario token, so a JUnit case maps back to a token but not to a scenario of the current plan.

## Decisions

- **Head only.** The regression run doesn't run on base. A failing earlier test on head is what matters; base results would only label a failure that was already there, at the cost of another VM.
- **One extra VM after the head run.** The earlier files run apart from the candidate's files, so their results never mix with the plan's tokens. The run happens once per verify run, after the repair loop, and not for a blocked head.
- **Tokens in the plan are skipped.** A MODIFIED scenario keeps its token, so an earlier test of it may fail by design; the plan's own test judges it.
- **Regressions are a separate list.** They have no scenario in the plan, so they're `{ id, message? }` entries rather than item verdicts. The verify agent doesn't repair them; they go to the build.
- **Unreadable regression run.** It blocks an outcome that would otherwise pass or be inconclusive, with detail `regression run: …`. It doesn't hide failed scenarios.

## Risks

- A change that removes or renames a scenario leaves an earlier test that fails. This change reports it as a regression; retiring such tests needs a later change, such as a dispute or a retire declaration.
- The extra VM adds about one install plus the earlier tests' run time to each verify.
