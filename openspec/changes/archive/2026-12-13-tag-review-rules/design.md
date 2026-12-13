## Context

`add-review-leader` added the lead turn, shard briefs, the `tests` and `contracts` lenses and the judge. Rules (`.loopfab/review/rules/*.md`, read at the base commit) carry `paths` and `exclude` and attach to reviewed files; a group gets the rules of its files and lens groups get none. The lead turn gets `files.json` and `diff.patch` only.

## Goals / Non-Goals

**Goals:**

- Let rule authors route a rule to the reviewer that looks at its concern across the change.
- Let the lead route rules the authors did not tag.
- Add whole-change security and performance reviewers.

**Non-Goals:**

- Removing a rule from a reviewer. A rule always reaches the shard that holds a matching file.
- Lenses or tags in the `solo` and `solo+` tiers. Their one group already has every matching rule.
- Built-in rules. Lenses carry a focus prompt, not rules of their own.
- Letting the lead start a lens.

## Decisions

- **Tags are the lens names.** `RULE_TAGS = LENSES = ['tests', 'contracts', 'security', 'performance']`. One list keeps the routing obvious: a tag names the lens that gets the rule. Free-form tags would need a mapping and give the author nothing to check against.
- **Frontmatter.** `tags` is an optional array of those literals with no duplicates; `description` is optional text of at most 200 characters. Both are decoded with the existing strict schema, so an unknown tag or key refuses the review with the rule's path. `ReviewRule` gains `tags` (empty when absent) and `description?`.
- **Matching rules.** A rule matches the review when it matches at least one reviewed file (the union of the reviewed decisions' rules). Only matching rules are routed, shown to the lead or attached; a rule that matches no reviewed file stays out of the review as today.
- **When a lens runs** (led and large only), after the lead or its fallback:
  - `tests`: the `tests` signal, or a matching rule tagged `tests`.
  - `contracts`: two or more shards, or a matching rule tagged `contracts`.
  - `security`: the `sensitive` signal, or a matching rule tagged `security`.
  - `performance`: a matching rule tagged `performance`.
    Lenses keep the `LENSES` order in the record. With four lenses and up to ten shards the group concurrency of 3 is unchanged.
- **Lens rules.** A lens gets the matching rules tagged with it, plus the lead's attachments for it. Tagged rules keep reaching shards through `paths`; a tag adds a reviewer, it does not move the rule.
- **Lead input and report.** When rules match, the lead also gets `rules.json` with `{id, tags, description, paths}` for each matching rule; the prompt asks it to attach rules that need a reviewer the paths would not give them. The report becomes `{shards: [{files, brief, rules?}], lenses?: [{lens, rules}]}`. The host keeps an attached id only when it names a matching rule, and a lens attachment only when that lens runs; anything else is ignored rather than failing the plan, since shards and briefs are still good. In the fallback there are no attachments.
- **Group rules.** A shard's rules are the union of its files' rules and its attachments, sorted. The record's `GroupProgress.rules` already holds ids, so the record schema does not change, and citation checks, rule inputs and status keep working from it.
- **Lens prompts.** `security`: injection, authentication and authorization, secrets in code, logs or errors, unsafe deserialization, path and command handling, and trust of external input. `performance`: work that grows with input inside loops, repeated I/O or queries, unbounded memory, blocking calls on hot paths, and missing limits. Both name the category to use for findings.
- **CLI.** The preview `rules:` line prints `id [tag, tag]` for tagged rules. The status group line appends `, rules: <ids>` when the group has rules.

## Risks / Trade-offs

- [More lens turns cost more] → lenses only run in led tiers and the new ones only when the repository tags a rule or marks files sensitive.
- [The lead attaches many rules to everything] → attachments are limited to matching rules, at most 100 exist, and each is at most 16 KiB; the cost is context, not correctness.
- [A security lens on the `sensitive` signal duplicates a shard's work] → the lens sees every shard finding as already reported and repeats are dropped as duplicates.
