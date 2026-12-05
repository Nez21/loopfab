# Design

## Context

`packages/sandbox` already owns VM lifetimes, command execution, and Git workspace transfer. There are no agent adapters or stations yet. The future app will choose concrete Layers; the station will depend on the agent contract, not on the adapter or how it starts a process.

## Goals / Non-Goals

**Goals:** Give the issue reader and the agent caller small, typed interfaces that can be exercised without starting a VM.

**Non-Goals:** A general frontmatter parser, a normalized agent event protocol, or a session model before a caller needs one.

## Decisions

1. **Decode caller-supplied text, not a path.** Export a strict Effect `WorkItem` schema for `{ id, body }`, its inferred type, and `decodeWorkItem(filename, markdown)`. The caller reads the file and supplies its basename. Recognize frontmatter only if the first line is exactly `---`; the next exact `---` line closes it. Allow blank lines and at most one `id:` line whose value is trimmed and validated, rejecting other fields and syntax rather than silently treating them as metadata. Without `id`, strip a final `.md` case-insensitively, lowercase ASCII, replace runs of non-ASCII-alphanumeric characters with one hyphen, and trim leading and trailing hyphens. Validate with `^[a-z0-9]+(?:-[a-z0-9]+)*$`; validate the body for non-whitespace without trimming it. Return a `Schema.TaggedError` with a reason of `invalid-frontmatter`, `invalid-id`, or `empty-body`. A YAML dependency and filename-based filesystem I/O would both exceed the current contract.
2. **Bind runtime details when providing the service.** Declare `Agent` with `Context.Service` at `@loopfab/contracts/Agent`. Its one operation, `run(prompt)`, returns `Effect<void, Quota | AgentError>`: the build stage gets its output from the workspace, not from a provider transcript. Use `Schema.TaggedError` with tags `quota` and `agent-error`; keep provider causes, prompts, and credentials out of these errors. Interruption remains Effect interruption. A result object or stream would force consumers to depend on outputs they do not use. The future adapter is responsible for binding the workspace and interruptible execution before providing the service.
3. **Use the same service in consumer tests.** Export `makeAgentFake(run)` from `./testing`, returning a Layer for `Agent` from the supplied effectful handler. Tests own captured requests, timing, and outcomes; the library does not maintain a scripted queue or mutable global state.

## Risks / Trade-offs

- A Markdown document starting with `---` is treated as having frontmatter. Document the delimiter and the supported `id` subset so malformed metadata fails visibly.
- The filename fallback is deterministic, not unique. Distinct filenames can yield the same slug; supply an explicit ID where they must differ. The future run layer owns ref collisions, not this decoder.

## Migration Plan

Additive workspace package; no caller migration. The Codex adapter and build station adopt it in separate changes.
