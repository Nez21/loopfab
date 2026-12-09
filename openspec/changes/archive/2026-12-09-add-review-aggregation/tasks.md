## 1. Station

- [x] 1.1 Add `aggregation.ts` (report schema, id listing, cluster acceptance, prompt) and the `aggregation` record field. Verify with unit tests for acceptance: complete, duplicate id, unknown id, missing id, empty cluster.
- [x] 1.2 Run the aggregation turn in the review scope and resolve clusters in the summary. Verify with station tests: below threshold no turn; above threshold clusters with computed severity; invalid, missing and failed reports keep the plain list and are not incomplete; quota pauses and the rerun runs only the aggregation; a finished review returns clusters without a VM.

## 2. CLI

- [x] 2.1 Print clusters in review output, status and workflow feedback. Verify with CLI tests.
- [x] 2.2 Extend the review smoke with a scripted aggregation turn and run it on a real VM.

## 3. Wrap up

- [x] 3.1 Update AGENTS.md files and CHANGELOG, run `pnpm check`, archive.
