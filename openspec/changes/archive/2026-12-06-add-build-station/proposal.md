# Proposal

## Why

A successful agent turn does not show that its changes pass the repository's checks. The first local workflow needs a host-controlled station that checks the captured candidate before publishing anything.

## What Changes

- Run one agent turn from a fixed local Git base and capture its candidate without using the host working tree or index.
- Validate the incoming Git bundle and reject changes to protected check inputs. Run the caller's trusted check on the exact candidate in a fresh, offline microVM without the agent's credential.
- Publish one host-authored commit to a new local `loopfab/<id>` branch only after a passing check. Return a structured outcome, including quota, no changes, and check failure.
- Keep the command-line entry point, report-file rendering, repair turns, durable run state, pushing, and pull requests out of this change.

## Capabilities

### New Capabilities

- `stations/build`: Capture, check, and conditionally publish a single local build candidate.

### Modified Capabilities

## Impact

- Add `@loopfab/build` under `packages/stations/build`; reuse the WorkItem, Agent, sandbox, and guest workspace contracts.
- Add host Git plumbing behind the station boundary. The station does not depend on a concrete agent adapter or CLI framework.
