# Design

## Context

The Codex adapter already reads the only consumer stream for the guest process. Its bounded JSONL parser in `packages/adapters/agent-codex/src/outcome.ts` currently interprets thread and terminal records and discards transcript items. CLI handlers in `apps/cli/src/command.ts` print summaries after the stations return. The station save helper in `packages/attempt/src/record.ts` and workflow saves in `apps/cli/src/workflow-run.ts` receive the committed revision from the Git ref store.

## Goals / Non-Goals

Use one event stream per invocation, with one path for live output and one safety boundary for both renderers. Keep save and publication notifications tied to successful writes. Event replay, uploading artifacts, pushing refs, streaming raw check output, and changing what a station persists are outside this change.

## Decisions

### Events originate where work happens

Use a provider-neutral, typed event reporter in `packages/contracts/src`, with an optional/default no-op path for existing callers. Pass scoped source information with the reporter. The CLI supplies the work item and stage for standalone invocations and the workflow dispatcher adds the configured step ID per execution. Use the standalone command's stage name as its step label. Give each actual VM lifetime an invocation-local identity and each agent turn a distinct turn ID. Keep the VM ID across multiple turns in the same VM. Use scoped context or bound reporters so one parallel reviewer cannot overwrite another reviewer's labels.

- Add an optional transcript sink to the agent turn contract in `packages/contracts/src/agent.ts`. In the Codex adapter's `index.ts` and `outcome.ts`, map completed agent messages and command start/result items from the existing framed stdout reader. Use allowlisted fields and the provider's item ID to pair command start and result within a turn. Preserve the current completion, exit, timeout and framing checks. Ignore unsupported item types for display. A second stream consumer would duplicate parsing and could compete for process output.
- Emit turn boundaries around the actual host agent call, including typed failures and handled interruption. Cover `packages/attempt/src/session.ts`, `packages/stations/spec/src/orchestrator.ts`, `packages/stations/spec/src/review.ts` and `packages/stations/review/src/turn.ts`. Record the result before capture, check, or save work starts. Adapter terminal records alone cannot confirm the host turn outcome.
- Emit check boundaries in the shared check path in `packages/attempt/src/check.ts` and at the framework-specific and archive checks in the spec and archive stations. Report exit status or a safe classification. Emit review group boundaries where groups dispatch and collect their turns, including parallel spec review and review station groups. Emit stage boundaries at the CLI station invocation paths, including workflow-dispatched archive. Route questions through the existing spec and workflow pause/report paths.
- Emit the save event after the successful station or workflow save in `packages/attempt/src/record.ts` and `apps/cli/src/workflow-run.ts`. Use the same run and checkpoint ref naming as the Git store, based on the owning stage namespace, including the workflow namespace for workflow records. Include the returned Git revision. Emit publication after the successful ref update in `packages/attempt/src/check.ts`, covering spec, build and archive. Reconstructing events from final outcomes would hide intermediate saves and blur the difference between a previous publication and a new ref update.

### The CLI owns serialization and display

Use a single reporter per command in `apps/cli/src`. Assign a UTC timestamp and an increasing sequence at serialized emission. Write whole records in sequence, with bounded memory and normal write backpressure. Await the state-save notification write before continuing past its reporting boundary. If the stream closes, end output using the CLI's failure or interruption path and let existing resource cleanup run.

Delivery is plain backpressure. Events are written in order, each write waits for the stream, and nothing is dropped or put on a deadline. A reader that stops reading but keeps the pipe open stalls the command, as it would any command-line tool; a reader that closes the pipe interrupts the command and cleanup runs. Agent turn deadlines are unchanged and independent of output. Earlier designs added delivery deadlines and drops on top of backpressure (a 5 second shutdown deadline, turn deadlines that counted time spent waiting on the reader). Each fix to how those deadlines interacted with turns, workflows and shutdown opened new cases, and CI readers do not stall, so they were removed. Effect logs and diagnostics go through the same stderr writer as other output.

Under GitHub Actions, guest-derived text on either stream, in either mode, is written so a line starting with `::` is not read as a workflow command; JSON stdout carries such text inside JSON strings, which already keeps it off line starts.

Rerun instructions are POSIX `sh` commands built from the original argument vector, including `--json` and resume flags, with managed secrets redacted per argument before quoting. An argument holding a control character cannot be shown exactly in a terminal, so human output says so instead of printing an altered command; JSON keeps the exact `rerunArgs`.

Version 1 uses an envelope with `version`, `type`, `timestamp` and `sequence`, applicable source fields `workItem`, `stage`, `step`, `vm` and `turn`, and a type-specific `data` object. Event names are:

| Types                                                                                                                                      | Data                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `agent.message`, `agent.command.started`, `agent.command.ended`                                                                            | Item ID and text or command, plus command output and exit code when available         |
| `stage.started`, `stage.ended`, `turn.started`, `turn.ended`, `check.started`, `check.ended`, `review.group.started`, `review.group.ended` | Operation identity when needed and a typed outcome on end                             |
| `question.asked`                                                                                                                           | Numbered questions and applicable context, options and rerun information              |
| `run.state.saved`                                                                                                                          | `ref`, `revision`, `status`, and `checkpointRef` and `checkpointCommit` when retained |
| `published`                                                                                                                                | Branch and commit                                                                     |
| `command.ended`                                                                                                                            | Handled result and exit code                                                          |

Add `--json` to the four command definitions in `command.ts`. JSON stdout carries structured events, including the handled command result and a structured result for review preview. Send human-only diagnostics and existing summary text to stderr in JSON mode through the same managed-secret protection. Keep the existing terminal eligibility rule for interviews. When JSON stdout is a terminal and an interview can proceed, route prompt rendering to stderr without changing the way answers are read. When stdout is piped, retain the existing noninteractive answer-file flow. Default human output retains existing summaries and labels live transcript lines by source, including multiline output. Escape display control characters so guest text cannot alter terminal formatting or imitate an unlabelled host event.

### Protect secrets before formatting

Keep credentials in the existing secret boundary. The CLI reporter uses only Loopfab-managed secret values already available to the invocation, registered before any data derived from them can be emitted. Redact complete framed fields before serialization or terminal display, including structured questions and summaries. Avoid serializing whole errors, environments, prompts, session files, or provider records. Do not expose unredacted text when redaction cannot be performed. Recursively apply protection to emitted string fields derived from inputs, guest output and recorded state, but not to generated envelope fields (`version`, `type`, `timestamp`, `sequence`), generated values such as outcomes, event names and exit codes, or JSON keys, and verify rendered output paths. Exact managed values split across VM transport chunks are handled by framing before mapping. Free-form repository content remains visible, as requested, and the examples explain that users should only run against repositories whose files they can expose in CI logs.

## Risks / Trade-offs

- Turn end can precede capture and save. Consumers that need persisted state should wait for `run.state.saved` and use its revision rather than infer persistence from turn success.
- A slow output consumer slows the run, and a stalled one stalls it. Backpressure preserves ordering without an unbounded transcript buffer; CI readers keep reading, and an interactive user can stop the command.
- Concurrent operations can interleave. Match source IDs and sequence instead of relying on adjacent records.
- Abrupt process termination can cut off delivery. The save remains authoritative in Git and an emitted save record confirms the reported revision. A consumer should act as it receives records.

## Migration Plan

No state migration is needed. Existing commands use human output by default and existing consumers can opt into the versioned JSON stream.
