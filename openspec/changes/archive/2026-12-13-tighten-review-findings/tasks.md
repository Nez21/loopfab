## 1. Station

- [x] 1.1 Add `confidence` and an optional `rule` citation to the reported finding; keep `confidence` optional in records. Verify with a station test that an old record without `confidence` still loads.
- [x] 1.2 Check rule citations and drop uncited `style` and `documentation` findings as out of scope, counted per round. Verify with station tests: accepted citation, unknown rule, quote not in the rule, uncited style finding dropped and counted, cited style finding kept.
- [x] 1.3 Re-file a finding whose quote anchors in exactly one other file of its group. Verify with station tests: moved on a unique match, unanchored on two matches or a match outside the group.
- [x] 1.4 Rewrite the review and filter prompts with the reporting criteria and filter limits. Verify with station tests on the prompt text.

## 2. CLI

- [x] 2.1 Print confidence when not `high`, the cited rule and the out-of-scope count. Verify with CLI tests.

## 3. Wrap up

- [x] 3.1 Update the review package `AGENTS.md`, the smoke's scripted findings and CHANGELOG; run `pnpm check`; archive.
