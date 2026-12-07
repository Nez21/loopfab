## Context

`runReview` (stations/review) takes the repository, base, head, selection, rounds, an agent VM spec and an agent binding, and needs `Sandbox` and `RunState`. The CLI already resolves agent settings and host checks for `build` and `spec`.

## Goals / Non-Goals

**Goals:** run a review from the command line with the real agent, show the result, resume after quota, show reviews in status.

**Non-Goals:** the filter turn, running review inside workflows, feedback and rule learning. Review publishes nothing, so it needs no git identity and no clean worktree.

## Decisions

- **Scope.** The same as the preview: the build run's recorded base against the tip of `loopfab/build/<id>`. Config and rules are read from that base.
- **Preflight.** Host checks (base URL, key, DNS) as for the other stages, then the build record and branch, the config, and the sandbox. A review never needs a clean worktree.
- **Settings.** Model, agent image and agent timeout resolve as for `build`. `rounds` comes from `--rounds`, then `review.rounds`, then 2.
- **Record.** Stage `review`, so the record is `refs/loopfab/runs/review/<id>`. The station decides reuse: the same head continues or returns the finished review; a new head starts over.
- **Output.** A summary line `review <id>: <outcome>` with counts, then each finding as `- [severity category] path:start-end: message`, followed by its suggestion indented when present. Incomplete groups and the number of dropped unanchored findings are printed when nonzero.
- **Exit codes.** 0 clean, 3 quota, 4 findings or incomplete, 1 stage failure, 2 refused. Findings exit nonzero like a linter; workflow routing will decide what they mean later.
- **Status.** Review runs appear in the list with stage `review` and the outcome; `loopfab status <id>` adds a review section with base, head, grouping, each group with its files and rounds, and the findings. A paused record shows `quota`; a running one shows `in progress`.

## Risks / Trade-offs

- Real models may quote code loosely; anchoring already ignores indentation, and unanchored counts make drops visible.
