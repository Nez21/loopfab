# @loopfab/review

Plans and (later) runs code review of the agent's work. Planning uses no agent: it freezes a base and a head commit, decides once per changed file whether it is reviewed or skipped and why, matches the repository's review rules from the base commit to each file, and groups the reviewed files.

- Depends on `@loopfab/attempt`, `effect` and `yaml` only (`type:station`).
- Rules are `.loopfab/review/rules/**/*.md` in the base commit: strict YAML frontmatter with `paths` and optional `exclude` globs, then the rule text. There are no built-in rules.
- Skip reasons, checked in order: `deleted`, `not-a-file`, `binary`, `secret`, `excluded`, `lockfile`, `too-large`, `over-limit`.
- Bad rules and unrelated revisions fail with `ReviewRefused`; unreadable git state with `StageFailure`.
- Tests run against real git repositories; nothing reaches the network or a VM.
