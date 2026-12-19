# Design

## Context

`command.ts` validates the stage, maps status errors to CLI diagnostics and prints status lines. In `status.ts`, the stage option reaches the listing path. The ID path assembles top-level sections, feedback builds and workflow step details. `showWorkflowRun` supplies the workflow summary and step metadata separately.

## Goals / Non-Goals

Reuse the existing per-stage renderers and preserve the ordering and blank lines of the full ID report. Keep selection within the five public top-level stages. Feedback rounds and workflow step namespaces remain part of the full ID report.

## Decisions

- Keep the accepted-stage validation and diagnostic routing at the CLI boundary. Remove the ID combination refusal and pass the validated stage to the ID detail path.
- Select the top-level record before rendering. Reuse the top-level spec, build, review, verify and workflow loaders and formatters. A selected workflow returns the existing summary lines, including step outcomes and history links. Only the full ID report expands child records. Filtering rendered text would depend on section boundaries that the renderers do not expose.
- On a selected-stage miss, check whether the ID has any record visible to the full ID view. Return a distinct missing-stage failure for a known ID and retain the unknown-ID failure otherwise. Reuse the record lookups and their error mapping. Preserve read failures as refusals so a failure to read state does not look like a missing run.

## Risks / Trade-offs

- Workflow summaries and expanded step sections both mention stage names. Select at the record boundary and test a workflow with a stored child record.
- An ID can exist only in a nonselected top-level stage. Check for existence only after a selected-stage miss so a successful lookup can return without reading unrelated details.
- The old scenario's refusal test is Verify-owned. Verify retires it when replacing the scenario. The similar refusal test in `command.test.ts` belongs to the CLI unit suite and needs to change during implementation.
