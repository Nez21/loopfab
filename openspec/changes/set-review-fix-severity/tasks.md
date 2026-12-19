## 1. Review station

- [ ] 1.1 Add `fixSeverity` to `ReviewInput` and compute `findings` only from findings at or above it.
- [ ] 1.2 Station tests: low-only review is clean with its findings; a medium finding gives `findings`; `low` keeps every finding; a recorded review rerun with another threshold.

## 2. CLI

- [ ] 2.1 Accept `review.fixSeverity` in the config and resolve it with a default of `medium`.
- [ ] 2.2 Pass it from `loopfab review` and the workflow review step.
- [ ] 2.3 Say `clean, N finding(s) below <severity>` for a clean review with findings.
- [ ] 2.4 Tests for config, settings and output.

## 3. Docs

- [ ] 3.1 CHANGELOG (breaking), example config and AGENTS.md.
