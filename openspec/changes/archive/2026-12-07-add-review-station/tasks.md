## 1. Station

- [x] 1.1 Add the review workspace, input folder and model grouping with validation and fallback. Verify with fake-sandbox tests: accepted groups, each invalid groups file falling back, agent error falling back, quota pausing, fewer than four files skipping the turn.
- [x] 1.2 Add group review rounds, anchoring and dedupe. Verify with tests: anchored finding, unanchored code, path outside the group, removed-line-only match, duplicate across groups and rounds, early stop, invalid report and agent error giving `incomplete`, prompt contents and read-only mounts.
- [x] 1.3 Record and resume. Verify with tests: quota pause then resume reviewing only the missing groups, finished run returned without a VM, changed head starting over, VM create failure as `StageFailure`.

## 2. Smoke

- [x] 2.1 Add an opt-in smoke test reviewing a seeded bug in real read-only microVMs. A station cannot import the Codex adapter, so the guest agent is scripted; the real-model review is covered by the add-review-cli smoke.

## 3. Wrap up

- [x] 3.1 Update AGENTS.md, validate the change and run `pnpm check`.
