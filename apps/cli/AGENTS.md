# @loopfab/cli

The `loopfab` command. It is the only package that picks concrete Layers: `SandboxLive`, the Codex agent, the git-ref run state, the OpenSpec adapter and Node services. It may depend on every library, station and adapter.

- `loopfab build <issue.md>` refuses with exit 2 before any VM starts when the host or repository can't support a run. Otherwise it runs one build from `HEAD`, with up to `--max-repairs` (default 2) repair turns, and publishes `loopfab/build/<id>`. A new run needs a clean worktree apart from the issue file.
- `loopfab build openspec/changes/<id>` builds a spec change committed at `HEAD`: the adapter supplies the prompt and the editable files (`tasks.md`), and the build reports `gate-changed` if the candidate changes anything else in that folder.
- `loopfab spec <issue.md>` drafts an OpenSpec change through `@loopfab/spec-egm-openspec` and publishes `loopfab/spec/<id>`. `build` and `spec` share the agent flags and preflight. On a terminal the agent's questions are asked in place and the run continues; otherwise they are printed with exit 5 and answered by rerunning with `--answers <file>`.
- Add bare `--review` to `loopfab spec` to opt into the five-stage EGM review after offline validation. Without it, there is no final review. Brainstorming is independent of the flag. Reruns retain the recorded selection, and cannot add final review to a run that started without it.
- `loopfab run <workflow> <issue.md>` runs a workflow (`workflow.ts`, `workflow-run.ts`): steps of the `spec` or `build` stage routed by outcome to another step, `done` or `stop`, bounded by `maxSteps` (default 6). The built-in `feature` (spec, build from the published spec change, and on `check-failed` a `revise` spec step fed the failed checks) and `fix` (build only) apply unless `workflows:` in the config replaces them by name. The workflow is recorded under `refs/loopfab/runs/workflow/<id>` and each step under `refs/loopfab/runs/<workflow>-<step>-<n>/<id>`. Quota and questions pause the workflow; rerunning continues the pending step. A step `{ gate: approval, on: { approved, rejected } }` waits for a human to approve the latest published commit: on a terminal it asks in place, otherwise it exits 6 and the user reruns with `--answers <file>` holding `yes` or the reasons to reject. A blank reply keeps waiting, a rejection becomes the feedback of the next `feedback: true` spec step, and gates don't count toward `maxSteps`. A step `{ tool: archive }` runs the archive station (`@loopfab/archive`, no agent) on the latest published build and moves `loopfab/build/<id>` onto the archive commit; both built-ins end with it (`fix` also ends `done` when the build has no change folder), and archive steps don't count toward `maxSteps` either.
- Settings come from the flag, then its env variable (`LOOPFAB_MODEL`, `LOOPFAB_AGENT_IMAGE`), then `.loopfab/config.yaml` read from the run's base commit (`config.ts`, strict, `version: 1`), then the defaults in `settings.ts`. Model, agent image and the build check command have no default. Host settings (base URL, key, DNS) never come from the file.
- Runs are recorded through `@loopfab/state-gitref` under `refs/loopfab/runs/<stage>/<id>`. Running the same issue again continues a paused or interrupted run of that stage from its recorded base; a finished run or a changed issue is refused.
- `loopfab review <id>` (`review.ts`) reviews the published build `loopfab/build/<id>` from the build run's recorded base with `@loopfab/review` and the Codex agent, prints anchored findings and the filter's dropped count, and exits 0 clean, 4 with findings or an incomplete review, 3 on quota (rerun to continue). `--preview` prints the plan without an agent. `review:` settings (`include`, `exclude`, `maxFileLines`, `rounds`) and rules are read from that base; the record lives at `refs/loopfab/runs/review/<id>`.
- `loopfab status [id]` lists recorded runs of every stage or shows one; an unknown id exits 1. Spec details show the planning phase and brief when recorded, pending questions, and final review progress and summaries by candidate.
- The model endpoint is any Responses API: `--base-url` or `OPENAI_BASE_URL` (default `https://api.openai.com/v1`). The key is read only from `OPENAI_API_KEY` and reaches the guest under the same name as a placeholder bound to the base URL's host.
- Exit codes: 0 published, 1 failure, 2 refused, 3 quota, 4 any other outcome, 5 questions waiting for answers.
- Unit tests use the sandbox fake and injected stations: `pnpm nx test @loopfab/cli`.

## Real end-to-end smoke

Build the agent image as documented in `images/agent-codex/AGENTS.md`, then:

```sh
LOOPFAB_CLI_SMOKE=1 OPENAI_API_KEY="$key" LOOPFAB_MODEL="$model" LOOPFAB_AGENT_IMAGE="$image" \
    pnpm nx test @loopfab/cli --skip-nx-cache -- src/__tests__/smoke.test.ts
```

Set `OPENAI_BASE_URL` for a non-default endpoint. A resolver that only private DNS can answer needs `LOOPFAB_CLI_SMOKE_DNS=<ip>` and `LOOPFAB_CLI_SMOKE_DNS_ALLOW_PRIVATE=1`. The smoke publishes a real branch, forces a real repair, pauses a run on a 429 from `httpbin.org` and continues it with the real API, and checks that a 429 alone ends as quota. It also drafts a real OpenSpec change, merges it, and builds it, and runs the `feature` workflow from an issue to a built change.
