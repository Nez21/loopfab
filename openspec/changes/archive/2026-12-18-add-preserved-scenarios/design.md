## Context

Verify judges each scenario from its base and head results. Passing on both is `pass` for a modified scenario and `inconclusive` for an added one, because a test that passes before the change may not test the change at all. Spec writers often add scenarios that pin existing behaviour next to a new option ("without `--stage` the listing stays the same"). Those pass on base by design.

## Decisions

- **A separate file, same format.** `.loopfab-verify/preserved.md` reuses the `not-testable.md` parser and rules, so the agent learns one format and intake treats both files the same way. A token in both files is a contradiction and rejects the candidate.
- **Only the passes-on-base case changes.** A preserved declaration turns `inconclusive / passes-on-base` into `pass / preserved`. Every other verdict is unchanged, so a declaration can't hide a missing or failing test.
- **The reason is shown.** The verdict carries the agent's reason as its message, so `loopfab verify`, `loopfab status` and the evidence packet show why the item counts as passing, and review and the conformance check can see it.
- **Frozen like `not-testable`.** The record keeps the preserved declarations beside the not-testable ones and a frozen rerun reuses them.

## Risks

- The agent could declare a real new behaviour preserved to avoid writing a stronger test. The declaration only applies when the test passes on base, the reason is printed next to the item, and the conformance turn sees each scenario's verdict.
