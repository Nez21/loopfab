## Why

Reviews of the agent-events build returned 26 to 49 findings per round, many of them style notes, pre-existing problems or speculation. The review prompt only says "prefer precision over recall" and gives the model no test for what counts. Codex's reviewer, Kilo's `/review` and Open Code Review all give one: report only what the change introduced and the author would fix, keep style out unless a rule asks for it, and say how sure you are. They also hold the filter to proof that can be read straight from the code, and never let it drop whole classes of risky findings.

This change tightens the prompts and the finding schema before the review leader lands, so the leader's judge starts from cleaner findings and the effect can be measured on its own.

## What Changes

- The review prompt states when to report a finding: the change introduced it, it is specific and fixable, the author would fix it, it names the affected code instead of assuming, and the change does not make it on purpose. Style and documentation findings need a review rule.
- Each reported finding carries a `confidence` of `high`, `medium` or `low`, and may cite a review rule with an `id` and a verbatim `quote` of the rule text.
- The host keeps a rule citation only when the rule applies to the group and the quote is in the rule text. A `style` or `documentation` finding without an accepted citation is dropped and counted as out of scope.
- A finding whose quote does not anchor in the file it names, but anchors in exactly one other file of its group, is moved to that file instead of being dropped.
- The filter prompt allows a drop only when the quoted code shows the finding is wrong directly, and never for findings about concurrency, resource safety, or a change in behaviour or compatibility.
- `loopfab review` prints the confidence when it is not `high`, the cited rule, and how many findings were out of scope.

## Capabilities

### Modified Capabilities

- `stations/review`: reporting criteria, confidence, rule citations, re-filing, stricter filter.
- `cli/review`: print confidence, rule and out-of-scope count.

## Impact

- `packages/stations/review`: `finding.ts` schema, `station.ts` prompts and anchoring, record field `outOfScope` on rounds.
- `apps/cli`: review output.
- Old records without `confidence` still load.
