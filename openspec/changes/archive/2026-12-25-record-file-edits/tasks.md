## 1. Record edits

- [x] 1.1 Add the `agent.files.changed` item and forward it from the Codex adapter; tests cover an applied edit, a failed one, a started one and an unknown kind
- [x] 1.2 Keep edits in transcripts and print them; tests cover order, redaction and printing
- [x] 1.3 Show edits in human and JSON output; tests cover both and redaction
- [x] 1.4 Tell judges about edits in the score prompt; the station tests pass

## 2. Docs and checks

- [x] 2.1 Update `examples/agent-events.md`, `CHANGELOG.md` and the `AGENTS.md` files that describe transcripts
- [x] 2.2 Run a real agent turn in the trial repository and find its edits in the transcript
- [x] 2.3 `pnpm check` exits 0
