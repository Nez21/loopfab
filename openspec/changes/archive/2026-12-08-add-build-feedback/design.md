## Context

Workflow fix steps run the build station with `revision: true` on the latest build commit and a prompt that appends `Address this feedback on the current build:` and the feedback. The standalone `loopfab build` records its run at `refs/loopfab/runs/build/<id>` and refuses a finished run and an existing `loopfab/build/<id>` branch.

## Goals / Non-Goals

**Goals:** answer a review of a standalone build with another build turn, using the same prompt shape and branch move as the workflow fix step; keep each round resumable and visible.

**Non-Goals:** reading findings from the review record automatically; feedback for `loopfab spec`; listing feedback rounds in `loopfab status` without an id.

## Decisions

- **Feedback text.** `--feedback <file>` is read as UTF-8; blank text or more than 64 KiB is refused (exit 2). The work item body becomes the issue (or the change's implementation prompt) followed by `Address this feedback on the current build:` and the text, exactly as in workflow fix steps.
- **Rounds.** Round `n` is recorded in the run-state namespace `build-feedback-<n>`. Preflight walks rounds from 1: when the last recorded round is unfinished, the build continues it, and its recorded digest must match the new prompt (otherwise refused: the feedback changed); when it is finished, or there is none, round `n + 1` starts. Rounds are created in order, so the walk stops at the first missing one.
- **Base.** A new round bases on the current head of `loopfab/build/<id>`; refused when the branch is missing. A continued round uses its recorded base. The station publishes with `revision: true`, so the branch moves from that base or the outcome is `branch-conflict`.
- **Other preflight.** As for a new build: clean worktree for a new round, change folder present at the base, identity, host checks. The existing branch is required instead of refused.
- **Commit message.** `loopfab: <id> feedback <n>`.
- **Output.** As for `loopfab build`; the rerun hint repeats `--feedback <file>`.
- **Status.** `loopfab status <id>` adds a section `feedback build <n>:` with the build details for each recorded round.

## Risks / Trade-offs

- A round that ended `check-failed` is finished; the next `--feedback` starts a new round on the branch head, which still holds the last published build, not the failed candidate. The kept candidate ref stays available to inspect.
