# Proposal

## Why

Users who know a work item ID and the stage they want must read the full status report. Combining the ID with `--stage` currently returns a refusal.

## What Changes

- Support `loopfab status <id> --stage <stage>` and reuse the selected stage's section from the full report.
- Show the workflow summary for `--stage workflow` and omit expanded step records.
- Exit 1 with `no <stage> run recorded for <id>` when the ID exists in another stage. Keep the existing unknown-ID diagnostic for IDs with no runs.
- Preserve the output of all existing status forms and the exit 2 refusal for invalid stage values.

## Capabilities

### New Capabilities

### Modified Capabilities

- `cli/status` adds stage selection to the work item detail view.

## Impact

The CLI status command and detail selection change. Run records and their namespaces retain their existing formats.
