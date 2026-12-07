## Context

OCR (Open Code Review) shows that a reviewer gets more precise when the host does the deterministic parts: one selection decision per file, per-file rule matching, and bundling related files into groups that each get their own agent. Loopfab reviews the work of its own build agent, so the scope is the build run's recorded base against the published build branch.

## Goals / Non-Goals

**Goals:**

- One explainable decision per changed file, with the same answer for the same commits and settings.
- Rules matched per file from trusted input: the base commit, not the reviewed branch.
- A preview that shows exactly what a review would send, with no agent and no VM.

**Non-Goals:**

- Running reviewers, filtering findings, anchoring comments (add-review-station, add-review-filter).
- Model grouping. With four or more files the station later asks the model for groups and falls back to the grouping defined here.
- Default review rules, and learning rules from feedback (add-review-learning).

## Decisions

- **Scope.** `planReview` takes a repository and two revisions, resolves them to commits once, and requires the base to be an ancestor of the head. Every later step reads those two commits only. The CLI passes the build run's recorded base and the tip of `loopfab/build/<id>`.
- **Changed files.** `git diff --raw -z -M` and `--numstat -z` between the commits, with external diff and textconv off. Renames count as one file under the new path.
- **Selection order.** The first matching reason wins, so each file has one reason: `deleted` (kept as context, not reviewed), `not-a-file` (symlink or submodule), `binary`, `secret` (`.env*`, `*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`, `*.p12`, `*.pfx`, never sent to a model, and `review.include` cannot admit them), `excluded` (a `review.exclude` glob, unless a `review.include` glob also matches), `lockfile` (common lockfile names, unless included), `too-large` (more changed lines than `review.maxFileLines`, default 1500) and `over-limit` (more than 200 reviewed files, in path order). Globs use `path.matchesGlob`.
- **Rules.** `.loopfab/review/rules/**/*.md` in the base commit. The id is the path under `rules/` without `.md`. Frontmatter is strict YAML: `paths` (one or more globs) and optional `exclude`. The body is the rule text and must not be empty. At most 100 rules of at most 16 KiB each. A bad rule refuses the review with its path; a rule is never dropped silently.
- **Grouping.** Fewer than four reviewed files: one group when they total at most 200 changed lines, otherwise one group per file (OCR's thresholds). Four or more: files sorted by path are grouped by parent directory, each group cut at 10 files and 800 changed lines; a single file over 800 lines is a group of its own. Each group lists the union of its files' rules.
- **Errors.** Unreadable git state is a `StageFailure` in phase `input`. Bad rules and unresolvable or unrelated revisions are `ReviewRefused` with a reason; the CLI turns that into exit 2.
- **Preview.** `loopfab review <id> --preview` refuses without a build record or build branch. Without `--preview` it refuses, saying that only the preview exists; the review station replaces that refusal.

## Risks / Trade-offs

- Directory grouping can split files that change together. → It is the fallback; model grouping arrives with the station.
- Secret patterns are a fixed list. → They only keep files from the model; a missed pattern is reviewed like any file, as it would be today by the build agent itself.
