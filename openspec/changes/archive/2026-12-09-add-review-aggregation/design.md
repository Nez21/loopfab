## Context

The review station anchors, deduplicates and filters findings, but each group reviews on its own. The workflow sends every kept finding verbatim to the fix build. On large reviews that list is long, repetitive and sometimes contradicts itself because the spec change does.

## Goals / Non-Goals

**Goals:**

- Turn many findings into a short list of causes the fix build and the user can act on.
- Keep every anchored finding visible and traceable.

**Non-Goals:**

- Dropping findings. Only the filter drops, and only with a quoted proof line.
- Re-reviewing the code or adding findings.
- Routing spec conflicts to the spec stage; a workflow may do that later.

## Decisions

- **When.** After every group is finished and the conformance turn (if any) has run, when the kept findings (code plus conformance) number more than `AGGREGATE_THRESHOLD = 10`. Not run on a quota pause. It runs on an incomplete review too, over the findings that exist.
- **Input.** `/tmp/loopfab-review-input/findings.json` lists each kept finding with an id: `c1…` for code findings and `s1…` for conformance findings, in the summary's order (severity, then path and line). The head checkout is mounted read-only at `/work`. The prompt names the spec change folder when the review checked conformance.
- **Report.** `/tmp/loopfab-aggregate.json`: `{"clusters":[{"title","cause","fix","specConflict"?,"findings":["c1",…]}]}`, at most 50 clusters, decoded strictly.
- **Host checks.** Every listed id appears in exactly one cluster, no cluster is empty, no unknown ids. Otherwise the aggregation is `skipped` with reason `invalid`. Severity is computed by the host as the highest severity among members, so the agent cannot lower it.
- **Failure.** Missing report: `skipped`/`report`. Agent error: `skipped`/`agent`. A skipped aggregation never makes the review incomplete; output falls back to the plain list.
- **Record.** `Progress.aggregation` (optional): `{status: complete|skipped, reason?, clusters: [{title, cause, fix, specConflict, findings: ids}]}`. Ids resolve against the summary, which is derived deterministically from the recorded progress. A finished review returns its clusters without a VM; a rerun after quota runs only the aggregation.
- **Summary.** `ReviewSummary.clusters` (optional) resolves ids into findings and conformance findings and carries the computed severity, sorted by severity.
- **Output.** When clusters exist, review output, status and workflow feedback print `- [severity] title (n finding(s))`, `  cause:`, `  fix:`, an optional `  conflicts with the spec change`, then the member finding lines indented. Without clusters, the current lines are unchanged.

## Risks / Trade-offs

- A cluster's cause may be wrong. Members stay listed and anchored, so the reader can check it.
- One extra turn on large reviews.
- Clustering hides nothing but can bury a minor finding inside a big cluster; severity is the members' maximum and members are listed.

## Migration Plan

Records without `aggregation` decode as before. No config change.
