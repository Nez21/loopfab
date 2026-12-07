## Context

`planReview` returns the frozen base and head, one decision per changed file, the matched rules and directory groups. OCR then hands each group to its own agent, lets the model propose groups when there are many files, and re-locates every comment by quoting code. The user's answers for M4: review the build agent's work since the recorded base, let the model group many files, no default rules, and every round is an independent turn.

## Goals / Non-Goals

**Goals:**

- The model only judges. Everything checkable (group shape, anchors, duplicates, coverage) is checked by the host.
- Reviewers see the head commit read-only and cannot change anything; the report is the only output.
- A review interrupted by quota continues where it stopped.

**Non-Goals:**

- The filter turn that removes findings with a cited proof (add-review-filter).
- The `loopfab review` command, settings and status (add-review-cli); workflow steps (add-review-workflow); learning rules (add-review-learning).

## Decisions

- **Input.** `ReviewInput {repository, id, base, head, selection, agentVm, bindAgent, rounds}`. `rounds` is at least 1. The station calls `planReview`; a refusal stays a `ReviewRefused`.
- **Workspace.** The host checks the head commit out into a scratch folder with hooks off, mounted read-only at `/work`. Review input is a second read-only mount at `/tmp/loopfab-review-input`: `diff.patch` (`git diff` of the group's files, base to head, 10 lines of context), `rules/<id>.md` for the group's rules and `confirmed.json`. Every VM is created from `agentVm` with these two mounts only.
- **Model grouping.** With at least four reviewed files, one grouping turn reads `files.json` (path and changed lines of every reviewed file) and writes `/tmp/loopfab-groups.json`: `{"groups": [{"files": [...]}]}`. The host accepts it when every reviewed file appears exactly once and each group has 1 to 10 files; group rules are recomputed from the plan. A missing or invalid file, or an agent error, falls back to the plan's directory groups and records `fallback`. Quota pauses.
- **Group review.** Groups run three at a time. Round `n` of a group is a fresh VM and a fresh agent binding. The prompt names the files, the rules, the confirmed findings to avoid repeating, and the report format: `{"findings": [...]}` with at most 20 entries of `path`, `code` (the exact lines of the head file the finding is about), `severity` (`critical`, `high`, `medium`, `low`), `category` (`bug`, `security`, `performance`, `maintainability`, `test`, `style`, `documentation`, `other`), `message` and optional `suggestion`. Decoding is strict. A round that adds no finding ends the group early.
- **Anchoring.** A finding's `path` must be a file of its group. `code` is split into lines with surrounding whitespace removed and blank edge lines dropped; it must match consecutive lines of the head file compared the same way, because models often quote code without its indentation, and the match must overlap a line the diff adds or changes (`git diff -U0` new-side ranges). The first overlapping match sets `startLine` and `endLine`. Findings that fail are dropped and counted per group as `unanchored`.
- **Duplicates.** Within a review, a finding with the same path and category as a kept finding whose range overlaps it is dropped. Kept findings are sorted by severity, path and line.
- **Failures.** A missing or invalid report, or an agent error other than quota, marks the round `incomplete`; the group keeps the findings of earlier rounds and stops. A VM that cannot start, or export failures other than a missing report, are `StageFailure` in phase `check`.
- **Outcomes.** `quota` when any turn hit quota (the run pauses after the other groups finish); otherwise `clean` (every group complete, no findings), `findings` (every group complete), or `incomplete` (some group incomplete; its findings and the incomplete groups are listed).
- **Record.** Stage `review`, keyed by the work item id. `progress.json` holds version, base, head, the groups and how they were made, each group's rounds (findings, unanchored count, status) and the outcome. A recorded run with the same base and head resumes: recorded groups are reused and finished groups are not reviewed again. A finished run with the same base and head returns its outcome without a VM. A different base or head starts a new review on the same run ref.

## Risks / Trade-offs

- Quoting code to anchor drops findings about removed code or whole files. → Deleted files are not reviewed; findings about missing code must point at the line where it belongs. The count of dropped findings is kept so the loss is visible.
- Three concurrent VMs per review use memory. → Fixed for now; becomes a setting if it hurts.
- Overlap-based dedupe can merge two different issues of one category on the same lines. → Rare, and the filter turn and learning loop operate on the kept finding anyway.
