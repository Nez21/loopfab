# Proposal

## Why

OpenSpec validation can tell whether a draft is structurally complete, but not whether it leaves important decisions unstated or gives the build enough information to proceed. Use Google’s Elephant–Goldfish Model (EGM) to plan and review the draft without creating a second specification.

## What Changes

- **BREAKING:** Rename the adapter package from `@loopfab/spec-openspec` to `@loopfab/spec-egm-openspec`. Keep the OpenSpec capability path and change format.
- Use a continuing Elephant session to interview the user and write OpenSpec artifacts directly. Use fresh, read-only Goldfish sessions to review the candidate against the repository without the planning conversation.
- Wrap the upstream OpenSpec and EGM skills with Loopfab's interview, artifact and review boundaries. Ship those skill resources alongside the pinned OpenSpec CLI in the Codex image.
- Separate structural validation, planning review, and human approval. OpenSpec remains the source for applying tasks and archiving verified changes; the adapter does not run either operation.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `spec-frameworks/openspec`: Define the renamed adapter and the EGM planning guidance it supplies while preserving native OpenSpec artifacts and validation.
- `stations/spec`: Run independent draft reviews, route findings to the planner, and distinguish a reviewed draft from an approved change.

## Impact

Rename the adapter directory and package, and update workspace references and tests. The spec station uses the shared interview and agent turn machinery; no EGM plugin dependency, additional station, or second spec format. No changes to the build or archive command in this change.
