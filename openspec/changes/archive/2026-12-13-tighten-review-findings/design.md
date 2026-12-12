## Context

The review station runs read-only Codex turns per file group, anchors each finding's quoted code on the host, dedupes, filters with a quoted proof, and aggregates. The prompt gives no criteria, the schema allows `style` and `documentation` freely, and a finding whose quote lands in another file of the group is lost.

## Goals / Non-Goals

**Goals:**

- Fewer findings the author would not act on, without the host losing real ones.
- Signals the coming leader's judge can use: confidence and rule citations the host has checked.

**Non-Goals:**

- An overall verdict. With groups, only the leader sees the whole review; it comes with `add-review-leader`.
- Dropping findings by confidence. The field is recorded and shown; the judge decides later.
- Run comparison across heads and coverage records.

## Decisions

- **Criteria live in the prompt, enforcement where the host can check.** The host cannot tell whether the change introduced a bug, but it can check that a style finding cites a rule that applies and that the quote is in it. Unchecked criteria stay prompt text, adapted from Codex's rubric.
- **`confidence` is a three-value literal**, not Codex's 0–1 number. Models are poorly calibrated at two decimals and a literal is easier to print and to compare. Required in new reports, optional in records so older reviews still load.
- **Rule citation is `{ id, quote }`.** The id must be one of the group's rules and the quote must match consecutive lines of the rule text, ignoring surrounding whitespace. A bad citation is removed and the finding kept, except a `style` or `documentation` finding, which is dropped as out of scope.
- **Re-filing stays inside the group.** A quote that does not anchor in its named file is tried against the other files of the group; exactly one match moves the finding there. Two or more matches, or none, leave it unanchored. Files outside the group stay out because another group reviews them.
- **Filter limits are prompt text.** The host already requires a verbatim proof and protects `critical` and `security`. The new subjects (concurrency, resource safety, behaviour or compatibility changes) have no category of their own, so only the filter can recognise them.
- **`outOfScope` is an optional count on each round**, summed into the summary like `unanchored`.

## Risks / Trade-offs

- Stricter criteria may suppress real findings. The smoke and the next agent-events review show the change in counts; the criteria are prompt text and easy to relax.
- Repos without review rules lose all style findings. That is the intent: no built-in rules.
