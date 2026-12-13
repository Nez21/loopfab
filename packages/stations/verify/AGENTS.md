# @loopfab/verify

Verifies a built change with checks the builder cannot see; the host computes the verdict. So far it holds the acceptance plan only: the station that runs it, the CLI and the workflow step come in later changes.

- Depends on `@loopfab/contracts` and `effect` only (`type:station`).
- `scenarioToken` names a scenario `sc:<8 hex>` from the SHA-256 of its capability, requirement and scenario name, each trimmed with whitespace collapsed. Verify tests carry the token in their name.
- `planAcceptance` turns the spec port's scenarios into one item per scenario, in order, with a digest over the items sorted by token. Two scenarios with the same token refuse the plan with `AcceptancePlanError`.
- The scenarios come from `Spec.scenarios(id)`; the station runs its command in the guest, never parses spec Markdown itself.
