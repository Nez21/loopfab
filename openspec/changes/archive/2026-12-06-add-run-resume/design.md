# Design

## Context

`RunState` stores a status, an optional checkpoint commit and opaque files per run, with compare-and-swap saves. `Agent.save` and `Agent.restore` move a conversation between VMs. The build station keeps one agent VM per run and repairs failed checks in the same conversation.

## Goals / Non-Goals

- Goal: quota, a crash, Ctrl-C or a transient build failure never loses more than the turn in progress.
- Non-goal: saving inside a turn, running two processes on one run at once, or a command to restart a finished run.

## Decisions

- **The station owns the run record.** It writes `progress.json` (format version, base, a SHA-256 of the issue body, check summaries, the pending prompt and the final outcome), `checks/<n>.stdout|stderr` and `session/<path>`. The CLI reads it through `loadRun`, so the format has one owner.
- **Checkpoint and session move together.** They are saved only after a turn whose candidate passed intake and whose check failed with repairs left, so the restored workspace and conversation always match. A turn that ends in quota leaves the previous checkpoint and keeps its prompt pending; the conversation of the lost turn is discarded with it.
- **The checkpoint is the agent's candidate commit.** It is fetched into the host repository before the save, and `refs/loopfab/checkpoints/<id>` keeps it reachable. On resume the VM clones the base, then `git read-tree -u --reset <checkpoint>` and `git reset -q`, so the agent sees the same uncommitted changes against the base as before.
- **Statuses.** `running` from the first save until the run ends, `paused` on quota, `finished` for every other outcome. A `BuildFailure` or interruption leaves the last save untouched, so the run stays resumable. A `running` run is resumed like a paused one.
- **Resume uses the recorded base.** HEAD may have moved; the clean-worktree check only applies to new runs. A changed issue body is refused.
- **Conflicts end the attempt.** A failed compare-and-swap is a `BuildFailure` in phase `state`; another process advanced the run.

## Risks / Trade-offs

- Two processes started at once on a new issue both run a turn; only the first save wins and the other fails. Acceptable for a local CLI.
- A finished run can only be restarted by deleting `refs/loopfab/runs/<id>`; the refusal says so.

## Migration Plan

Old report folders under `<git-common-dir>/loopfab/runs/` are left alone.
