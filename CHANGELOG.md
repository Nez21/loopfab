# Changelog

## Unreleased

- `loopfab run <issue.md> --check <command>` runs one Codex build turn in a microVM against any Responses API endpoint and publishes `loopfab/<id>` when the check passes in a fresh offline VM.
- A failed check gets up to `--max-repairs` repair turns in the same agent session.
- Runs are recorded under `refs/loopfab/runs/<id>`: rerunning `loopfab run` on the same issue continues a run paused by quota or interrupted, and `loopfab status [id]` shows recorded runs.
- The spec station can draft native OpenSpec changes with `@loopfab/spec-egm-openspec` and publish them on `loopfab/spec/<id>` after offline validation and independent Goldfish review. Scope decisions pause for user input; publication does not approve, apply, or archive the change.
