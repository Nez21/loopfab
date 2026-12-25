## Why

Transcripts hold the messages and commands of an agent but not its file edits. A scorer that asks whether tests ran after the last edit cannot answer from them, because nothing shows when the edits happened.

## What Changes

- The Codex adapter forwards each finished file edit: the paths, whether each was added, updated or deleted, and whether the edit was applied.
- Transcripts keep edits in order with messages and commands. `loopfab transcript <id> <number>` prints them.
- The event stream carries them as `agent.files.changed`, and human output shows one line per file.
- The score station tells judges that a transcript line can be an edit.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agents/codex`: supported transcript items include file edits.
- `cli/transcripts`: transcripts hold and show file edits.
- `cli/events`: file edits have a human form.

## Impact

`packages/contracts`, `packages/adapters/agent-codex`, `packages/stations/score`, `apps/cli`, `examples/agent-events.md`. Kept transcripts stay readable; they have no edits.
