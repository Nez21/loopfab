# @loopfab/spec

Drafts a spec for one work item: one agent session writes the directory named by the `Spec` port, a fresh offline VM checks it, the port lists problems, and repair turns fix them. Depends on attempt, contracts, sandbox and Effect; the app selects the spec framework and agent adapters.

- Publish only the draft directory: the published tree is the base tree with that directory replaced, as one host-authored commit on `loopfab/spec/<id>`. Entries in it must be regular files.
- With `feedback`, the run revises the draft already in the base: the port's `revise` prompt starts the session, and publication moves `loopfab/spec/<id>` from the base (a moved or missing branch is `branch-conflict`). The record keeps a digest of the feedback, so a resume needs the same feedback.
- When the adapter calls for brainstorming, the shared interview gates fresh Goldfish on explicit readiness and native drafting on explicit alignment. Keep the hypothesis, reports and approved brief private to run state.
- Final review is opt-in. The station dispatches the adapter's upstream stages against the validated candidate and records each completed report before proceeding. Draft-only reviewers get no repository history or peer reports. Other assignments get only the reports from the same candidate allowed for their stage, at `/tmp/loopfab-prior-reports/reports.json`. Missing reports or unresolved blockers and majors prevent publication. Quota pauses at the current candidate without a new planner turn. Repairs use the same planner; a changed candidate is validated and reviewed again. Publication never approves, applies or archives the change.
- The agent asks the user questions by writing `/tmp/loopfab-questions.json` and ending its turn. Questions pause the run with the workspace as checkpoint and the agent session saved; a call with `answers` resumes it. Without answers, pending questions come back without creating a VM. A malformed file gets one correction turn; `maxQuestionRounds` bounds the interview.
- Record each run through the `RunState` port: `progress.json` holds workflow identity, planning and review progress, checks and outcome; separate files hold check output, `interview.json` and the agent session. Older records are inspectable but must be restarted if their run predates the planning workflow.
- Run `pnpm nx test @loopfab/spec` for station tests with host Git and VM doubles.

## Real microVM smoke

Use the agent image from `images/agent-codex/AGENTS.md` (any cached image with Git and a POSIX shell works):

```sh
LOOPFAB_SPEC_STATION_SMOKE=1 LOOPFAB_SPEC_STATION_SMOKE_IMAGE="$image" \
    pnpm nx test @loopfab/spec --skip-nx-cache -- src/__tests__/smoke.test.ts
```

It runs a deterministic agent that asks a question in a real guest, resumes from the checkpoint with the answer, and checks that only the draft directory is published.
