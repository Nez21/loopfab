# Design: Add the spec port

## Context

The spec stage will run an agent in a VM cloned from the base commit, export the draft folder, and check it in a fresh offline VM that holds the base plus the draft. The stage must not know OpenSpec's file layout, commands or JSON. A spike in the agent image showed that OpenSpec 2.2.0 runs offline in about 0.3 s per command, that `validate --strict` passes a change with no design or tasks, and that `status --json` reports which planned artifacts exist.

## Goals / Non-Goals

**Goals:** a port small enough for a second framework later; an OpenSpec adapter whose check is decided only by OpenSpec's own output; repair prompts that name the failing file.

**Non-goals:** turning an approved change into a build work item (the CLI change adds that), goldfish review (M7), archiving.

## Decisions

- **The port describes, the station executes.** `Spec` returns paths, prompts and a shell command, and reads command output. It never touches a VM or the host, so the station keeps control of VMs, network and cleanup, and the adapter needs no sandbox dependency.
- **One draft folder per work item.** The draft is a repository-relative folder. Only that folder leaves the agent VM; edits elsewhere are discarded.
- **Check output is one stream.** The OpenSpec check prints the `validate` JSON, a record-separator line, then the `status` JSON. A missing or unreadable part is a `SpecError`, since it means the check itself broke, not that the draft is wrong.
- **Problems, not pass/fail.** The check result is a list of problems with an optional path. An empty list means the draft passed. Validation issues of every level count, because the check runs in strict mode. A planned artifact with no file is a problem naming that artifact.
- **Decode only what is used.** OpenSpec's JSON carries many fields that change between releases. The adapter decodes the fields it reads and ignores the rest instead of rejecting unknown keys. The image pins the CLI version, so a format change arrives with an image change.
- **Bounded prompts.** At most 50 problems, each message cut to 500 characters, go into a repair prompt.

## Risks / Trade-offs

- The agent may write outside the draft folder and lose that work → the prompt says where to write, and the station discards the rest by design.
- OpenSpec may change its JSON → pinned CLI version; the adapter's tests use recorded outputs.

## Migration Plan

New packages and an image rebuild. Callers must rebuild the Codex image to get the OpenSpec CLI.
