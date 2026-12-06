# Proposal

## Why

Goldfish should challenge the direction before the Elephant writes a draft, as they do in upstream EGM. The optional final review is a separate check of the finished draft, not a substitute for brainstorming.

## What Changes

- Have the Elephant assess the issue against the current repo. Draft directly when the behavior and scope are settled; otherwise use upstream EGM to clarify consequential choices, run fresh Goldfish, and align on the brief before drafting.
- Remove the automatic post-draft reviewer pair. A bare `loopfab spec <issue> --review` opts into the upstream five-stage review after offline OpenSpec validation; it does not change brainstorming. No value or other preset is accepted.
- Keep OpenSpec as the only published plan. Preserve the shared interview, bounded repair, review progress on resume, and publication for separate human approval.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli/spec`: Accept a boolean `--review` and preserve the selection across resumes.
- `cli/status`: Show brainstorming progress and optional final review results.
- `spec-frameworks/draft`: Describe the planning workflow and optional final review without performing I/O.
- `spec-frameworks/openspec`: Wrap pinned EGM skills and hand the agreed brief into native OpenSpec drafting.
- `stations/spec`: Preserve interview and validation boundaries, require evidence of fresh Goldfish, and gate publication on any requested final review.

## Impact

Touches the CLI, framework contract, spec station, OpenSpec adapter, Codex adapter and image. Supersedes the previously implemented but unarchived `--review default|full` design. No separate station, build approval rule, or archive change.
