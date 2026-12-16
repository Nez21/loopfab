## Why

When the agent VM cannot reach the model endpoint, for example because the endpoint only resolves through a private DNS server, Codex prints `Reconnecting... waiting for network` and retries forever, ignoring its retry settings. A run then waits out the whole agent timeout (30 minutes in the first trial) and ends as `agent-error: timeout`, which does not say what went wrong.

## What Changes

- The Codex adapter fails the turn as `agent-error` with the new reason `network` once Codex reports waiting for the network three times in a row, about 17 seconds after the first attempt.
- `network` joins the provider-neutral `agent-error` reasons.
- The CLI summary of a `network` failure says the agent VM could not reach the model endpoint and that a private endpoint needs `--dns` or `LOOPFAB_DNS`.

## Capabilities

### Modified Capabilities

- `agents/turn`: `network` is an `agent-error` reason.
- `agents/codex`: repeated network waits fail the turn as `network`.
- `cli/build`: the outcome line explains a `network` failure.

## Impact

`packages/contracts/src/agent.ts`, `packages/adapters/agent-codex/src/outcome.ts`, `apps/cli/src/summary.ts`, tests and CHANGELOG.
