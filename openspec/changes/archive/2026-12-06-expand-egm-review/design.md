# Design

## Context

Loopfab currently dispatches Goldfish only after drafting. The unarchived implementation adds an optional five-stage runner but duplicates upstream sequencing. The upstream split is brainstorming with fresh Goldfish, followed by drafting and an optional review of the finished plan.

## Goals / Non-Goals

- Let upstream EGM own the review instructions, sequenced stages, and brainstorming lenses. Keep the adapter a wrapper and OpenSpec the only published plan.
- Keep Loopfab in charge of its interview, draft validation, run records, repair and publication.
- Do not add another station, a review mode selector, interstage approval gates for final review, or build/archive coupling.

## Decisions

1. **Decide from evidence, not issue size.** Start by reading the issue and relevant specs and code. Draft directly if the Elephant can state the problem, in/out scope, observable behavior and how to tell it is done, and the repo or user has already settled any consequential choice. Brainstorm if a missing answer or competing option would change the requirements, scope, compatibility, risk, or chosen direction. Look up facts before asking; file layout, task breakdown, and other reversible implementation details can wait for the draft. `--review` does not participate in this decision.
2. **Exit brainstorming on alignment, not a round count.** Use the pinned `egm-brainstorm` skill and the shared interview. Ask only questions that could change a decision, get explicit readiness on the working hypothesis, then run fresh Goldfish. Draft once the brief states the problem, scope, observable success and agreed direction, and the user has resolved or explicitly accepted consequential objections and aligned on the brief. Reopen only if new evidence changes that direction. An exhausted interview budget is not approval. Keep the brief private to run state and carry decisions into `egm-draft` and `openspec-propose`. Feedback revisions use the same decision rule; settled revisions use `egm-resolve` without starting over.
3. **Use the runtime to prove fresh dispatch.** First probe the pinned image with a real headless Codex turn. Establish the no-fork spawn option and collect launcher completion evidence rather than relying on a parent-written summary. Share the planner VM only if children cannot retrieve its interview transcript, session files or private notes. Otherwise use fresh isolated bindings and let the skill direct them. Unsupported or incomplete collaboration fails visibly; there is no in-context fallback.
4. **Make `--review` a boolean.** With it, run pinned `egm-review` in `uninterrupted` mode against a read-only validated candidate. Assemble a temporary document with an unambiguous implementation-plan heading and keep reports outside the candidate. Prefer one orchestration VM; use a separate draft-only VM for Comprehension if access cannot be enforced inside it. Without the switch, there is no final review.
5. **Accept native evidence, not a verdict.** Save verified per-reviewer completion and bounded structured findings with their source reports, including the cold-reader paraphrases and false-compromise assessment. Persist against the exact candidate, resume incomplete work on quota, and never credit missing or stale reports. Let the skill decide stage order; Loopfab checks completion of all five stages before publication.
6. **Keep one host publication gate.** Send actionable findings to the same Elephant through bounded repairs; scope decisions still require the user. Revalidate edited drafts and repeat any selected final review. Only reopen brainstorming when the direction changes. Publish only the validated native change and never approve, implement or archive it.

## Risks / Trade-offs

- Fresh context alone does not prevent file access in a shared VM. Test parent-only and repository-only markers, child failure, and the adapter's ability to capture completion evidence before replacing the current runner.
- The upstream skill emits Markdown. Preserve provenance when translating findings; a synthesized summary alone can omit an unresolved finding.
- Multi-agent execution can still exhaust quota; removing VM boots does not reduce upstream reviewer count.

## Migration Plan

Record a new workflow identity and final-review boolean. Keep older records readable for status but require an explicit restart of unfinished runs that lack the new workflow identity. Finished and already published drafts are unchanged. Remove the unpublished mode selector and duplicated final-review sequencing instead of aliasing them.
