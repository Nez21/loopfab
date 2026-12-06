# Proposal: Add the spec port

## Why

M6 adds the spec stage: an agent turns an issue into a spec change that the user approves before any build. loopfab defines no spec format of its own, so the stage needs a port that says how a spec framework is drafted and checked, and one adapter for OpenSpec, which this repository already uses.

## What Changes

- `@loopfab/contracts` gains a `Spec` service: where a work item's draft lives, the prompt that asks an agent to write it, the shell command that checks a draft inside a VM, how to read that command's output into problems, and the repair prompt for those problems.
- `@loopfab/contracts/testing` gains a fake `Spec`.
- New `@loopfab/spec-openspec` drafts one change in `openspec/changes/<id>/`. Its check runs `openspec validate --strict --json` and `openspec status --json`; the draft passes only when it is valid and every artifact the schema plans exists.
- The Codex base image adds the OpenSpec CLI 2.2.0 with telemetry and update checks off, so the agent can follow OpenSpec's own instructions and the check VM can validate offline.

## Capabilities

- `spec-frameworks/draft` (new): the spec port.
- `spec-frameworks/openspec` (new): the OpenSpec adapter.

## Impact

- New package `packages/adapters/spec-openspec` (`type:adapter`), depending on `@loopfab/contracts` and `effect`. No new npm dependency; the OpenSpec CLI exists only in the guest image.
- Nothing uses the service yet; `add-spec-station` adds the stage that does.
