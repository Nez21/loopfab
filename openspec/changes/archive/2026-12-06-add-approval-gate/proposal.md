## Why

Workflows publish and build without a person looking at the result. That is the right default for small fixes, but some changes need someone to read the spec before code is written, or the build before it is called done. Approval stays automatic unless a workflow asks for a gate.

## What Changes

- A workflow step may be an approval gate, `{ gate: approval, on: { approved: <step>, rejected: <step> } }`, instead of a stage. The gate shows the latest published branch and commit of the workflow and waits for a decision.
- A waiting gate pauses the workflow with exit 6. The decision is given like an answer: on a terminal it is asked in place; otherwise the user reruns with `--answers <file>`. A reply of `yes` approves; any other text rejects and becomes the feedback of the next spec step with `feedback: true`.
- Gates do not count against `maxSteps`, which bounds stage runs.
- `loopfab status` shows a waiting gate and the commit it waits on, and records each decision with its commit.
- Built-in workflows keep running without gates.

## Capabilities

### Modified Capabilities

- `cli/workflow`: approval gates, exit 6, rejection feedback.
- `cli/config`: declare and check gate steps.
- `cli/status`: show gates.

## Impact

- `apps/cli` only: the workflow schema and validation, the runner, the `run` command output and status. Stations and adapters are unchanged.
