# Proposal

## Why

As recorded runs accumulate, users must scan the entire status listing to find runs of one stage.

## What Changes

- Add `--stage` to filter the run listing to one of `spec`, `build`, `review`, `verify` or `workflow` while preserving the existing line format and order.
- Report an empty filtered listing and refuse invalid stage values or a filter combined with an ID.
- Preserve status behavior when the option is absent.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli/status`: Filter the recorded run listing by stage.

## Impact

The CLI status command, listing logic, command tests and user-facing changelog are affected. No new dependency or state format is needed.
