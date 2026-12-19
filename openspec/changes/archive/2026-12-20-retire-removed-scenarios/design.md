## Context

Acceptance tests name their scenario with a token, `[sc:<8hex>]`, hashed from capability, requirement and scenario name. Verify reruns earlier acceptance files on head and reports a failing case whose token is not in the plan as a regression. OpenSpec's `show --deltas-only` gives REMOVED requirements and RENAMED ones by name only, with no scenarios, and a MODIFIED requirement lists only the scenarios it keeps.

## Decisions

- **Removed scenarios come from the main spec.** The scenarios command also prints `openspec show <capability> --type spec --json` for each capability with a delta whose main spec exists, after a record separator. The reader marks as `removed` every main-spec scenario of a REMOVED requirement, of the old name of a RENAMED requirement, and of a MODIFIED requirement that the new text no longer lists. The guest runs on the build commit before archive, so the main specs are still the base's.
- **The host removes retired files.** Removing a file is mechanical, so the host does it instead of trusting the agent to: every earlier acceptance file whose content names a retired token is left out of the base, head and published trees. The agent only gets the list, to write still-valid cases from those files again in new files. A file mixing retired and current cases loses all of them until the agent writes them again; a token in a new file that isn't in the plan is shown as an orphan, as before.
- **Removal-only changes need no agent.** With no plan items, verify used to end `skipped`. With retired files it now publishes head without them, reruns the remaining earlier tests and passes when nothing regresses, so the archive step can apply the removal.
- **Archive applies removals with a check.** The tests carry each retired file's path, mode and blob. The archive station removes a file that still has that blob, skips one already gone, and refuses one whose content changed.
- **This repository stops running acceptance folders in `pnpm check`.** The build can't edit protected acceptance tests, so a build that removes behaviour would fail its own check. Verify's regression rerun covers the earlier tests instead.

## Risks

- A token can only be retired when its scenario appears in the main spec. A scenario whose test was written but whose main spec was edited by hand outside a change stays a regression.
- Leaving acceptance tests out of `pnpm check` means a change landed by hand isn't checked against them. The acceptance command can still be run by hand.
