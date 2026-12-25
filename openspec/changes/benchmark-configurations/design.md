## Context

`runWorkflow` reads the config from the commit at `HEAD`, writes its records and branches to the repository it runs in, and reports usage on `turn.ended`. `runWithOutput` stores telemetry and transcripts in that same repository. `scoreWork` reads config and scorers from `HEAD`. The script station runs a command on a commit in a fresh VM.

## Goals / Non-Goals

**Goals:** compare configurations fairly on real past work, at a known maximum cost.

**Non-Goals:** other agents than Codex, trials in parallel, statistics beyond means and counts, creating tasks from old runs, and running benchmarks in CI.

## Decisions

- **A temporary repository per trial.** All existing code runs unchanged in it, and removing it removes the trial. Overriding the config in memory was rejected: runs read the config from a commit in several places, and records would land in the user's repository. The repository is made with `git init` and a fetch of `base` alone, so later commits are absent.
- **The trial base is one commit on top of `base`** that replaces `.loopfab/`, without `benchmarks/` and `scorers/`. After the run a second commit restores the plain `.loopfab/` of `HEAD`, so `scoreWork` sees the scorers and the unchanged judge settings.
- **The issue file lies outside the repository** and is named after the trial, `trial-<8 hex>`. The name says nothing about the task or configuration, because the agent sees it in branches and commits.
- **Solved is decided by a command, not by a judge.** Scorers add detail. The check runs through the script station on a commit that adds the hidden files to the build; it replaces files the agent wrote at the same paths. It uses the image, limits and dependencies of the build check of `HEAD`.
- **Trials run in the same process** through `runWithOutput` with a writer that prints one progress line per step. This keeps transcripts, redaction and telemetry, and lets tests use fake stations. Usage comes from `turn.ended` events. Once the limit is reached, the next `turn.started` is held and the trial is interrupted, so a trial whose last turn passes the limit still finishes. A failed turn reports no usage and is not counted. Parallel reviewers can pass the limit by the turns already running.
- **A version is a digest** of the task file and of the trial's `.loopfab/` tree, workflow name, scorer files and judge settings. Adding a task or configuration therefore keeps the other results.
- **Tokens include cached input**, as in `loopfab stats`; the comparison also shows the cached part. Prices are left out because loopfab does not know them.

## Risks / Trade-offs

- Few trials show large differences only. The comparison prints counts next to every mean, and the example says so.
- The model may know a public repository's later history. Nothing in loopfab can prevent that; private or recent tasks avoid it.
- A dependency cache or a host in `allow` could let an agent fetch the solution. The example warns about it.
- A `feature` workflow can pause for questions. The example uses `fix` and shows `spec.maxQuestionRounds: 0`.
- Trial commits and transcripts add objects to the user's repository. They are local refs that the user can delete.
