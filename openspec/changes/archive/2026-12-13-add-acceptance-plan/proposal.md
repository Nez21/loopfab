## Why

Acceptance verify needs one test per scenario the change adds or modifies, and a way to tell which test covers which scenario. The spec port only hands out prompts and commands; nothing lists a change's scenarios, and scenario titles alone are not unique (ten titles repeat across the current specs, and "No findings" appears twice in `stations/review`). This change gives verify a frozen plan to build on.

## What Changes

- The spec port gains `scenarios(id)`: a command that prints the change's spec deltas, and a reader that turns its output into the ADDED and MODIFIED scenarios with their capability, requirement, title and text. REMOVED and RENAMED deltas give no scenarios.
- The OpenSpec adapter implements it with `openspec show <id> --type change --json --deltas-only`, run in the guest like every other OpenSpec command.
- A new `@loopfab/verify` station package names each scenario with a token `sc:<8 hex>` taken from the SHA-256 of its capability, requirement and title, and builds an acceptance plan: one item per scenario plus a digest of the plan. It refuses a plan in which two scenarios share a token.

## Capabilities

### New Capabilities

- `stations/verify`: scenario tokens and the acceptance plan.

### Modified Capabilities

- `spec-frameworks/openspec`: list a change's scenarios.

## Impact

- `packages/contracts/src/spec.ts`: `SpecScenario`, `SpecScenarios` and `Spec.scenarios`; the spec fake in `testing.ts` and the inline fake in `packages/stations/spec/src/__tests__/smoke.test.ts`.
- `packages/adapters/spec-egm-openspec`: the command, the reader and tests on recorded `openspec show` output.
- New `packages/stations/verify` (`type:station`): `scenarioToken` and `planAcceptance`, with tests and an `AGENTS.md`.
- Nothing runs the plan yet; the verify station, CLI and workflow step come in later changes.
