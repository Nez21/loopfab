# Proposal

## Why

Verify summaries can make declared scenarios look like failed tests because they omit the number not testable.

## What Changes

- Include the number of not-testable scenarios in verify summaries when nonzero.

## Capabilities

### Modified Capabilities

- `cli/workflow`: Describe not-testable scenarios in verify step summaries.

## Impact

CLI workflow and status summaries, their tests, and user-facing documentation.
