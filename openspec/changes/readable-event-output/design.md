# Design

## Context

See [proposal.md](proposal.md) for the problem and [the event delta](specs/cli/events/spec.md) for observable output. In `apps/cli/src/output.ts`, `runWithOutput` protects input-derived event fields and serializes event delivery under the stdout semaphore. Human formatting and JSON serialization already branch at that point. The stream writer owns backpressure and pipe closure. Questions have a separate human prompt path.

## Goals / Non-Goals

Keep display state within a single invocation and derive it from the same ordered event stream users see. Preserve the existing question and summary paths, JSON serialization, and stream lifecycle. Use Node's built-in styling without adding a dependency.

## Decisions

1. Keep the human renderer in `apps/cli/src/output.ts`. Create its heading state and turn lookup inside `runWithOutput` and update them under the stdout permit. Use original stage, step and turn IDs as lookup keys, with an absent step falling back to the stage. Assign numbers by distinct turn ID even when a label takes precedence for display. This keeps numbering stable with interleaved events and prevents redaction collisions from merging distinct sources. Reusing the shared envelope for human numbering would put presentation state into the JSON path and event contracts.
2. Build plain display segments before styling. Protect input-derived text, escape control characters while preserving line breaks, and keep generated type names, outcomes and exit codes intact. Recognize just the two supported quoted shell wrappers, preserving the script text for display and leaving other command strings as supplied. This format does not need shell evaluation or a shell parser dependency. Handle command text, its optional exit suffix and captured output independently so the five-line cap counts output only. Treat a final newline as a line terminator and preserve internal blank lines. Use the width of the unstyled opening prefix and its separator for indentation, including the heading when present. ANSI styling must contribute zero columns.
3. Pass the destination stream to `styleText` via the existing writer abstraction. Use stdout for event styling and keep injected writers usable as non-terminal sinks. Let Node resolve terminal support and the color environment. Probes against the actual stream avoid coupling event colors to whichever terminal is attached to the process's own stdout. Apply dim to the bracketed label, cyan to transcript lines, and red to the exit suffix or applicable outcome token so adjacent segments retain their styles.
4. Keep GitHub Actions workflow-command shielding on human event lines. Continuation lines can start with whitespace and then `::` or `##[`, so inspect their plain text before applying styles and retain the existing neutralizing prefix when needed. Keep the existing JSON serialization branch and stream write ordering.

```text
Run event and source, in stdout write order
  ├─ protected JSON envelope → stdout
  └─ protected human segments → compact layout → runner shielding and styling → stdout
```

## Risks / Trade-offs

- Long runs accumulate one turn mapping per distinct turn. The map expires with the invocation and stores only source keys and ordinals.
- Shell wrappers containing extra arguments or compound outer commands need their full text to convey what ran. Match the complete wrapper with a single quoted argument before shortening.
- Process environment can affect color assertions. Run color cases with isolated environments and controlled stream capabilities so they verify Node's behavior without leaking environment changes into existing JSON tests.

## Files and verification

- `apps/cli/src/output.ts` owns invocation-local rendering, stream-aware styling and the existing write path.
- `apps/cli/src/__tests__/output.test.ts` exercises stdout through `runWithOutput` with reported events and controlled streams. Update human assertions, including the GitHub Actions continuation case, and add fixtures for the compact layout, output limit and color policy. Preserve the JSON expectations.
- `apps/cli/AGENTS.md` documents the human transcript and Node color behavior for CLI users and maintainers.
- `CHANGELOG.md` records the user-facing format change under Unreleased.

Run the output test file from `apps/cli` before `pnpm check`.
