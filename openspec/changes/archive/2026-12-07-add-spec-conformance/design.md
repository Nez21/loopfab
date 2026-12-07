## Context

The review station plans groups of changed files and runs read-only Codex turns per group, then filters findings. A build that came from a spec change still has `openspec/changes/<id>/` at the reviewed head, because archiving happens after review in both built-in workflows. OpenSpec 2.2.0 ships `opsx:verify` only as an agent skill: it reads the change, then reports CRITICAL/WARNING/SUGGESTION issues under completeness, correctness and coherence without changing files.

## Goals / Non-Goals

**Goals:** check the implementation against its spec change inside the existing review, with the same VM isolation, recording and resume; keep the station free of OpenSpec knowledge.

**Non-Goals:** running the check on archived changes or arbitrary specs; filtering conformance findings (the filter turn proves code findings wrong from code, which does not fit "a requirement is missing"); learning rules from conformance findings.

## Decisions

- **Port shape.** `Spec.conformance(id)` returns `{ directory, prompt }`. The adapter's prompt says what to read and how to judge; the station appends the report format, so the report schema stays with the station that decodes it.
- **When it runs.** The CLI passes `conformance: Option<SpecConformance>` in `ReviewInput` (always the adapter's description for the work item id). The station runs the turn only when `directory` is a tree at the reviewed head. The decision is deterministic for one scope, so resume recomputes it.
- **One turn, run alongside the groups.** Label `review-conformance`, read-only checkout at `/work`, `diff.patch` (-U3, every changed file, not only reviewed ones) and the file list in the input folder. It runs even when no file is selected for code review. The turn is concurrent with the group reviews (one VM more than `GROUP_CONCURRENCY`).
- **Report.** `/tmp/loopfab-conformance.json`: `{"findings": [...]}`, at most 20, each with `dimension` (`completeness`, `correctness`, `coherence`), `severity` (the review severities), `requirement` (text naming the requirement, scenario, task or design decision), `message`, and optional `path` + `code`, `suggestion`. With `path` and `code`, the host locates the quote anywhere in that file at head; if it is not found the finding is dropped and counted as unanchored. Without them the finding is kept with no location — a missing implementation has no line to point at.
- **Record.** `Progress.conformance` (optional): `{ status: complete | incomplete, reason?, findings, unanchored }`. Absent means not yet run or not applicable. Duplicate findings (same dimension, requirement and message) are dropped.
- **Outcome.** Any conformance finding makes the review `findings`; an incomplete conformance turn makes it `incomplete`; quota pauses and the rerun runs only what is missing.
- **Output and feedback.** A `conformance:` section after the code findings: `- [severity dimension] requirement: message` plus `  at: path:start-end` and `  suggestion:` when present. The workflow feedback lists the same lines after the code findings.

## Risks / Trade-offs

- Unlocated findings can't be checked by the host → kept because a missing requirement is exactly the case worth catching; the severity guidance asks for `critical`/`high` only when a requirement or scenario is unmet.
- Low-severity conformance suggestions also route to the fix build, like low code findings today → consistent; tune with routing later.
- One more model turn per review of a spec change.

## Migration Plan

Records without `conformance` decode as before; finished reviews are unchanged.
