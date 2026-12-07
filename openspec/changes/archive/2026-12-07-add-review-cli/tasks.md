## 1. Station

- [x] 1.1 Export a reader of the recorded review (status and outcome). Verify with a station test.

## 2. CLI

- [x] 2.1 Add `review.rounds` to the config and the review settings. Verify with config tests.
- [x] 2.2 Run `loopfab review <id>` with the Codex agent, print findings and exit by outcome; keep `--preview`. Verify with fake-station tests: clean, findings, incomplete, quota then resume, refusals, stage failure.
- [x] 2.3 Show review runs in `loopfab status`. Verify with status tests.

## 3. Smoke and wrap up

- [x] 3.1 Add a CLI smoke reviewing a seeded bug with the real model in real microVMs.
- [x] 3.2 Update AGENTS.md and CHANGELOG, validate, run `pnpm check`.
