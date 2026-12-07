# @loopfab/review

Plans and runs code review of the agent's work. Planning uses no agent: it freezes a base and a head commit, decides once per changed file whether it is reviewed or skipped and why, matches the repository's review rules from the base commit to each file, and groups the reviewed files. `runReview` then reviews each group in fresh read-only VMs and anchors the findings on the host.

- Depends on `@loopfab/attempt`, `@loopfab/contracts`, `@loopfab/sandbox`, `effect` and `yaml` only (`type:station`).
- Rules are `.loopfab/review/rules/**/*.md` in the base commit: strict YAML frontmatter with `paths` and optional `exclude` globs, then the rule text. There are no built-in rules.
- Skip reasons, checked in order: `deleted`, `not-a-file`, `binary`, `secret`, `excluded`, `lockfile`, `too-large`, `over-limit`.
- With four or more reviewed files one grouping turn proposes groups in `/tmp/loopfab-groups.json`; anything invalid falls back to directory groups.
- Each round is an independent turn with the head checkout at `/work` and `diff.patch`, `rules/<id>.md` and `confirmed.json` at `/tmp/loopfab-review-input`, both read-only. It writes `/tmp/loopfab-review.json`. Groups run three at a time; a round with nothing new ends its group.
- A finding is kept only when its quoted `code` matches lines of a file in its group that the diff adds, ignoring surrounding whitespace. Overlapping findings of the same path and category are dropped.
- After its rounds, each group with findings gets one filter turn with `findings.json` that writes `/tmp/loopfab-filter.json`. The host drops a finding only when the quoted evidence exists verbatim at the head; `critical` and `security` findings are never dropped. A missing or invalid filter report keeps every finding.
- When `ReviewInput.conformance` names a spec change folder that exists at the head, one `review-conformance` turn runs next to the groups. It gets `diff.patch` and `files.json` and writes `/tmp/loopfab-conformance.json` with completeness, correctness and coherence findings. A quoted line that is not found drops the finding; a finding without a quote is kept without lines. Any conformance finding makes the review `findings`; a missing report makes it `incomplete`. Conformance findings get no filter turn.
- The record lives under the `review` stage: quota pauses, a rerun on the same head reviews only unfinished groups, a finished review returns without a VM, and a new head starts over.
- Bad rules and unrelated revisions fail with `ReviewRefused`; unreadable git state and VMs that cannot start with `StageFailure`.
- Default tests use real git repositories and the fake sandbox. The smoke runs a scripted guest agent in real microVMs: `LOOPFAB_REVIEW_SMOKE=1 LOOPFAB_REVIEW_SMOKE_IMAGE="$image" pnpm exec vitest run src/__tests__/smoke.test.ts` from this folder.
