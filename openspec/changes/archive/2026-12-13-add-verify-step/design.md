## Context

The verify station (`@loopfab/verify`) plans scenarios from the spec change at head, writes hidden tests once, publishes them to `loopfab/verify/<id>`, and reruns them without an agent when it sees a new head with the same plan digest in its record. `loopfab verify <id>` runs it standalone under the `verify` record namespace. Workflow steps today get a fresh record per run (`<workflow>-<step>-<n>`), and only spec, build, review, approval and archive steps exist.

## Goals / Non-Goals

**Goals:**

- Run verify as a workflow step and route its outcome.
- Keep tests frozen across verify rounds of one workflow run.
- Send failed scenarios to a build without showing the tests.
- Cap the repair loop after failed scenarios at two rounds in the built-in `feature`.

**Non-Goals:**

- Verify in the built-in `fix` workflow: a fix has no spec change, so verify would always skip.
- Disputes, regression across the whole suite, or rerunning inconclusive items.
- Sharing records between `loopfab verify` and workflow verify steps.

## Decisions

- **Record namespace.** A verify step records under `<workflow>-<step>` with no run number, so each run of the step finds the earlier record, its published tests and its base results. The station then returns the recorded outcome for the same head, reruns frozen tests for a new head, and writes new tests when a revised spec changes the plan digest. The step record still lists the namespace.
- **Inputs.** Base is the workflow base, head the latest published build commit. Settings come from `verifySettings` with the workflow config, `--acceptance` from `loopfab run`, and the agent flags. The agent image and model are the same as the other steps.
- **Refusals.** When the workflow has a verify step, settings are resolved up front, so a missing acceptance command refuses with exit 2 before any VM starts. A new run also refuses when `loopfab/verify/<id>` exists, as it does for the spec and build branches.
- **Feedback.** On `failed`, the feedback is a header naming the build commit, then for each `fail` item: `capability / requirement / scenario`, `(regression)` when it passed on base, the scenario text indented, and the observed failure message. The plan is read from the verify record after the step, as `loopfab verify` does. Test files and names are not included.
- **`maxRuns`.** An optional positive integer on stage steps. When a step is due and the record already holds that many runs of it, the workflow ends `budget-exhausted` with the note `step <name> already ran <n> time(s)`. This is checked before `maxSteps`. Gates and tool steps don't take it.
- **Counting.** Verify steps count toward `maxSteps`, even when they rerun frozen tests without an agent. The default rises to 10 to leave room for spec, build, verify, two repairs with their verifies, review and a fix.
- **Built-in `feature`:**

  ```yaml
  spec: { stage: spec, on: { published: build } }
  build: { stage: build, on: { published: verify, check-failed: revise } }
  verify: { stage: verify, on: { passed: review, skipped: review, inconclusive: review, failed: repair } }
  repair: { stage: build, feedback: true, maxRuns: 2, on: { published: verify } }
  review: { stage: review, on: { clean: archive, incomplete: archive, findings: fix } }
  fix: { stage: build, feedback: true, on: { published: verify } }
  revise: { stage: spec, feedback: true, on: { published: build } }
  archive: { tool: archive, on: { archived: done } }
  ```

  `blocked` and the other failures stop the workflow, so a person looks at a broken test command or VM instead of a build being sent to fix it.

- **Validation.** A verify step can't take `feedback` or be the start step; with no published build the workflow stops with a note.
- **Output.** When the last step is a verify step, `loopfab run` prints the same lines as `loopfab verify`.

## Risks / Trade-offs

- [Running `loopfab verify <id>` after a workflow run] → its own record has no published tests, so publishing hits `branch-conflict`. Accepted for now; the workflow is the main path.
- [Existing users of `feature` without an acceptance command] → the run is refused with a message naming `--acceptance` and `verify.acceptance.command`.
