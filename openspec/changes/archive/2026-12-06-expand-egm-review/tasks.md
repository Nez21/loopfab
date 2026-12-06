# Tasks

## 1. Runtime feasibility

- [x] 1.1 Probe pinned headless Codex in a real VM: verify no-fork child dispatch, child completion evidence, parent transcript and private file isolation, failure visibility, and Comprehension's draft-only boundary. Select native dispatch where proven and isolated dispatch where required; fail closed when independent review cannot run.

## 2. Upstream brainstorming and OpenSpec handoff

- [x] 2.1 Add thin wrappers and pinned image assets for the upstream workflow. Give the Elephant evidence-based entry and exit criteria for brainstorming. Verify a settled issue drafts directly, a consequential choice triggers brainstorming, and remaining implementation detail does not prolong an aligned brainstorm.
- [x] 2.2 Run and record the upstream workflow. Verify explicit readiness and alignment, seven fresh brainstorming lenses, missing child completion, exhausted interview limits, and native OpenSpec handoff without publishing the EGM brief. Verify old-run refusal without VM startup or record mutation.

## 3. Optional final review and CLI

- [x] 3.1 Replace the default reviewer pair and duplicated five-stage sequencing with optional upstream `egm-review`. Verify read-only inputs, required report provenance, quota resume, rejection of incomplete reports, same-planner repair, and revalidation and review of a revised tree.
- [x] 3.2 Wire bare `--review`, recorded selection, resume instructions and status. Remove the mode selector and its tests, docs and changelog entry; replace them with coverage and documentation for the new workflow. Verify CLI invocations with no switch, the boolean switch, old flag values, and paused runs.

- [x] 3.3 Name the reason of every `review-failed` outcome and print the blocker and major findings of the current candidate in the spec output and `loopfab status`. Verify the reason in the record, findings limited to the current candidate, nits omitted, and that the CLI tests fail without the output.

## 4. Integration

- [x] 4.1 Exercise brainstorming and optional final review in a real VM on the pinned image, including a failed child and exact draft-only publication. Run strict OpenSpec validation and `pnpm check`.
