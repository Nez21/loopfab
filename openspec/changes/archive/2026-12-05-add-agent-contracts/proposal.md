# Proposal

## Why

The first build turn needs a stable issue format and a way to call an agent before the build station and Codex adapter can be written independently. The station should be able to handle quota exhaustion and test its own behavior without knowing how an adapter runs.

## What Changes

- Add `@loopfab/contracts` with a `WorkItem` schema and a pure decoder for issue Markdown. An explicit frontmatter `id` wins; otherwise use a slug of the filename.
- Define a provider-neutral Effect `Agent` service for one turn with distinct `quota` and `agent-error` failures.
- Export a fake Agent Layer from `@loopfab/contracts/testing` for deterministic consumer tests without a provider, CLI, VM, or network.

### Out of Scope

Codex integration and its image, MCP, CLI and file I/O, workspaces and Git, and retries or session resumption.

## Capabilities

### New Capabilities

- `work-items/markdown`: Decode an issue document into a validated work item with a stable identifier and Markdown body.
- `agents/turn`: Run a single agent turn through a provider-neutral service and distinguish quota exhaustion from other failures.

### Modified Capabilities

None.

## Impact

Adds a private `type:lib` workspace package with `effect` as its only runtime dependency. Existing sandbox capabilities and APIs are unchanged. The build station and provider adapters will consume this package in separate changes.
