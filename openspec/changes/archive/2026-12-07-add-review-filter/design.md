## Context

`runReview` reviews each group in independent rounds, anchors each reported finding to changed lines on the host and deduplicates. Nothing removes a finding that anchors. Open Code Review runs a filter turn that may drop a comment only on two grounds and never drops protected subjects; its grounds are checked by the model itself.

## Goals / Non-Goals

**Goals:**

- Drop findings that the code at the reviewed commit disproves, with evidence the host verifies.
- Never lose a finding because the filter failed.
- Keep the record resumable and readable by older records.

**Non-Goals:**

- Ranking or rewriting findings.
- Filtering across groups; cross-group duplicates are still removed by the existing deduplication.
- A setting to turn the filter off. It runs only when a group has findings.

## Decisions

- **One filter turn per group, after its rounds.** The turn sees the group's findings (numbered), the group diff and the head checkout, all read-only, and writes `/tmp/loopfab-filter.json`: `{"dropped": [{"index", "path", "code", "reason"}]}` with at most one entry per finding. The VM label is `review-g<n>-filter`.
- **Evidence is checked on the host.** `code` must match consecutive lines of `path` at the reviewed commit, ignoring surrounding whitespace like anchoring does. The path may be any file in the head tree, because the disproof often sits in a caller or a type outside the group. A changed line is not required. Accepted drops are recorded with the evidence's line range.
- **Protected findings stay.** Findings of `critical` severity or the `security` category are never dropped, whatever the filter says. These are the findings where a wrong drop costs most.
- **Rejected proposals are counted.** A drop with an unknown index, a duplicate index, a protected finding or evidence that doesn't match is rejected and counted, so a filter that keeps inventing evidence is visible.
- **Failures keep findings.** A missing or malformed filter report or an agent error records the filter as `skipped` and keeps all findings. It doesn't make the review incomplete, because the findings themselves are complete.
- **Record.** Each group gains an optional `filter: {status: complete|skipped, dropped: [{index, reason, path, startLine, endLine}], rejected}`. A group is finished when its rounds are done and it either has no findings or has a filter. Quota during the filter pauses the review; a rerun on the same head repeats only the missing filters. Records without the field still decode.
- **Summary.** `ReviewSummary.findings` excludes dropped findings; `ReviewSummary.dropped` lists each dropped finding with its reason and evidence, and `rejectedDrops` counts rejections. A review whose findings are all dropped is `clean`.

## Risks / Trade-offs

- A real quote can still be used to argue a wrong point: the host proves the code exists, not that it disproves the finding. Protection of critical and security findings, and showing every drop with its evidence, limit the damage.
- One more turn per group with findings adds time and tokens. Groups without findings skip it.

## Migration Plan

None. Recorded reviews without filters are read as before; a rerun of an unfinished review on the same head runs the filter for groups that have findings.
