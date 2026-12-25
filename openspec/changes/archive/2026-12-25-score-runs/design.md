# Design

## Context

- A run keeps only the digest of its issue. `keep-transcripts` adds the prompt and activity of every turn, and the first prompt holds the issue text.
- `loopfab review` and `verify` find their build through the standalone `build` run. A workflow keeps its builds in other namespaces, so `score` has to read the workflow record.
- The verify station already has a turn that reads a finished change and writes a JSON report (`checkConformance` with `reportTurn`).
- Telemetry may not hold text written by an agent, and a score has a reason.

## Goals / Non-Goals

**Goals:** compare runs across models, instructions and skills; judge an old run again after a rubric change; parts that M14 benchmarks can call.

**Non-Goals:** scoring in workflows, sampling, several votes per call, `extends` and shared scorers.

## Decisions

- **One `target` per scorer.** Judging a result and judging a way of working need different rubrics. Open Factory allows a list of stages; one name is enough until a rubric needs two.
- **A `change` judge does not see the turns.** The agent's own account of its work would sway the judge. It gets only the first prompt, to know what was asked.
- **Turns belong to a run by workflow and base commit**, because one ref holds every run of a work item.
- **Labels, not numbers, from the judge.** Labels with descriptions vary less than free numbers. The judge does not see the scores, so it cannot aim for one.
- **Scorers and config come from `HEAD`.** Other files come from the base of the run so that a build cannot change its own checks. Here the user starts the command, wants the current rubric, and builds cannot change `.loopfab/`. The blob ID of the file is stored, so results of different rubric versions are never mixed. The alternative, the worktree, would allow quick edits but store IDs of rubrics that exist nowhere.
- **Score the build commit.** Verify adds acceptance tests and archive moves the spec change. Neither is the work being judged.
- **`--issue` only as a fallback**, for runs without a spec change or transcripts. The recorded digest proves that the file is the right one.
- **One VM per scorer, one after another.** Rubrics cannot influence each other, and a quota stop leaves the finished results stored. Running them in parallel can come later.
- **No repair turn.** An invalid report ends `not-scored`; the user can run that scorer again with `--scorer`.
- **Own log.** `makeGitTelemetry` becomes a shared append-only log with a ref prefix and file name, on the compare-and-swap code that `keep-transcripts` shares; telemetry and scores are two services on it.
- **Shared frontmatter parsing.** The scorer loader and the skill loader use one helper in `apps/cli/src/base-files.ts`. The review rules keep theirs, because a station cannot import from the app.
- **Shared diff inputs.** The diff and changed-file list of the conformance check move to `@loopfab/attempt`.

## Risks / Trade-offs

- A judge varies between calls → `stats` shows the count and mean; the docs say to compare several scores, not one.
- A judge may favour code from its own model → `score.agent.model`, recommended in the example config.
- The scored code and transcripts can hold text aimed at the judge → the prompt treats file contents as data. A score decides nothing on its own, so the damage is one wrong number.
- Each scorer reads the change again and costs tokens → scoring runs only on command, and `stats` shows the cost under stage `score`.
