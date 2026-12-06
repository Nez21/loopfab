# Design

## Context

`Spec` supplies the draft prompt and decodes offline check output without doing I/O. The spec station owns candidate capture, turns, repairs and publication. The shared interview from `share-agent-interview` provides the pause/resume mechanism for planning decisions.

## Goals / Non-Goals

- Keep a single set of planning artifacts and bind review results to the exact candidate that was reviewed.
- Reuse the spec station rather than introducing a second station or making adapters start agent sessions.
- Use upstream skill assets, not the EGM plugin runtime, standalone document templates, or exact round and convergence rules. Do not change how build applies tasks or how verified changes are archived.

## Decisions

1. **Rename the concrete adapter; keep the capability.** Move `packages/adapters/spec-openspec` to `packages/adapters/spec-egm-openspec` and rename the workspace package to `@loopfab/spec-egm-openspec`. Keep `spec-frameworks/openspec` as the capability ID because users still consume OpenSpec changes. There is no old-name alias or change-folder migration.
2. **The adapter supplies prompts; the station runs reviews.** Extend the draft description with an optional review policy describing the reviewer prompts. The renamed adapter supplies the two Goldfish lenses; other adapters can continue with structural validation alone. Keep reviewer status and findings separate from `Spec.problems`, which describes deterministic validation issues.
3. **Review clean snapshots, not the Elephant session.** Start each reviewer with a fresh agent session seeded from the filtered candidate tree. Do not restore the planner checkpoint or give reviewers the interview transcript or one another’s reports. Treat the source and draft as read-only input; only collect the structured review report, never a reviewer’s workspace changes. Key reports by candidate tree and reviewer, and retain them with run progress rather than publishing them in the change folder.
4. **Treat review as a publication gate, not execution approval.** Send actionable findings back to the same planning session. Use the existing repair budget for draft revisions and the interview to resolve scope changes; no silent scope decisions if the interview limit is reached. A changed candidate must pass validation and fresh review. Failed or unusable review is explicit, not equivalent to zero findings. Human approval refers to the published revision; OpenSpec apply and post-verification archive remain distinct operations.
5. **Keep upstream skills and CLI in the guest image.** Generate the OpenSpec proposal skill from the pinned CLI at image build time and install the relevant resources from a pinned EGM revision. The Elephant uses EGM planning and resolution guidance and OpenSpec artifact instructions. Goldfish use the EGM design critic and implementation-readiness personas and standards. Loopfab supplies the stage boundary, artifact mapping, interview transport, report format, and review dispatch. General adapter tool provisioning and CLI setup are out of scope.

## Risks / Trade-offs

- Fresh reviewers can disagree or miss issues. Bound repairs, retain findings and their dispositions, and keep human approval separate from review completion.
- Reviewer runs add latency. Run the independent lenses against the same candidate and do not spend reviewer turns on a structurally invalid draft.
- Resume must not treat old findings as evidence for a new candidate. Reuse a recorded result only when it matches the exact candidate and reviewer; otherwise review the current candidate.

## Migration Plan

Finish the shared-interview change first. Migrate the package directory, workspace lockfile importer, package docs, and callers in the same apply. Existing OpenSpec artifacts, capability IDs, and published branches need no migration.
