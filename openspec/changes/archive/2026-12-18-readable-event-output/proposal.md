# Proposal

## Why

Repeated work item names and full VM and turn identifiers crowd out the messages and commands people follow during a run. Long command results also push later activity out of view.

## What Changes

- Print a work item heading once and use compact stage, step and turn prefixes.
- Display messages with `>` and shell commands with `$`. Indent continuation lines and cap displayed command output at five lines.
- Use Node's terminal color handling to distinguish prefixes, transcript lines and failures.
- **BREAKING** for consumers parsing the default human event text. The machine interface remains `--json`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli/events` gains compact human event rendering and terminal colors.

## Impact

The shared CLI event writer, human output assertions, CLI guidance and changelog are affected. JSON Lines, event producers, run records, exits and resume behavior retain their existing contracts.
