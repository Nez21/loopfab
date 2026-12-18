# Design

## Context

The status command parses an optional ID in `apps/cli/src/command.ts`. `apps/cli/src/status.ts` lists spec and build through `STAGES`, then review, verify and workflow through their respective loaders. Each listing already formats the same four fields; the ID path separately loads details across stages. See the proposal for motivation.

## Goals / Non-Goals

**Goals:** Keep the filtered result a subsequence of the existing listing, and use the CLI's refusal path for invalid inputs.

**Non-Goals:** Change recorded state, individual run details, feedback or workflow step namespaces, or introduce additional filters.

## Decisions

- Parse an optional string option at the command boundary, validate it against the five public stage names, and reject its combination with an ID before listing. Explicit validation can use the existing refusal and exit-code path; relying solely on a CLI choice parser risks its generic argument error using a different exit code.
- Pass the optional validated stage into the listing path and select the matching top-level stage namespace while retaining its existing loader and formatting. Keep the unfiltered path's order and empty message. Filtering already-rendered lines was considered, but would require reading every namespace even when only one is requested.
- Use the existing status fixtures and command-level tests to cover all stage types, ordering, empty output and refusal codes. A user-facing changelog entry records the new option.

## Risks / Trade-offs

- A stage can be omitted from a branch of the listing logic or diverge from the accepted values → exercise all five names and compare filtered lines with the unfiltered listing.
- Parser errors may bypass the refusal exit code → test invalid stage and ID combinations through the executable command.
