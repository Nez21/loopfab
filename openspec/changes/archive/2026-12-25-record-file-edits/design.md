## Context

Codex 0.172.0 reports edits made with its patch tool as `file_change` items with `changes: [{ path, kind }]` and a `status`.

## Goals / Non-Goals

**Goals:** show when an agent edited which files.

**Non-Goals:** the content of an edit. The run's diff has the final content, and content would fill the 2 MiB limit.

## Decisions

- Only finished items are forwarded. An edit starts and ends at almost the same time, so a start event adds nothing.
- An unknown status or kind makes the item unrecognized and it is left out, as for other unknown items. It does not fail the turn.
- Paths are kept as Codex reports them, which is the path in the VM.

## Risks / Trade-offs

- Edits made by a shell command, such as `sed -i`, are not `file_change` items. They show only as commands.
- Codex reports a rename as an update of the old path, without the new one.
