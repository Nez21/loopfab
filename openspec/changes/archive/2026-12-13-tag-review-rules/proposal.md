## Why

Review rules reach a reviewer only through `paths`. In led reviews a lens never gets a rule, and the lead never sees the rules, so a rule about tests, contracts or security only reaches whichever shard holds a matching file and never the reviewer that looks at that concern across the change. There is also no reviewer that looks at the whole change for security or performance.

## What Changes

- A rule may carry `tags` from a fixed list (`contracts`, `tests`, `security`, `performance`) and a one-line `description`. Untagged rules behave as before; an unknown tag refuses the review.
- `security` and `performance` become lenses next to `tests` and `contracts`. In led tiers a lens runs when its own signal holds (changed tests for `tests`, two or more shards for `contracts`, a sensitive file for `security`) or when a rule that matches a reviewed file carries its tag. `performance` runs only through tagged rules.
- A lens gets the matching rules that carry its tag.
- The lead turn sees the matching rules (id, tags, description, paths) and may attach any of them to a shard or a running lens. Attachments only add rules; path matching stays the floor. Unknown or unmatched rule ids are ignored.
- `--preview` prints each rule's tags, and `loopfab status` lists the rules of each group.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `stations/review`: rule tags and descriptions, the security and performance lenses, rules for lenses, and rule attachment by the lead.
- `cli/review`: rule tags in the preview and group rules in the status.

## Impact

- `packages/stations/review`: `rules.ts` frontmatter, `ReviewRule`, `lead.ts` (lenses, lead report, prompt, acceptance), `station.ts` planning of lens groups and rules.
- `apps/cli/src/review.ts`: preview and status lines.
- `examples/full/.loopfab/review/rules/`: documents `tags` and `description`.
