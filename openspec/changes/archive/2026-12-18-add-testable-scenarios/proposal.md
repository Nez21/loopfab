## Why

Verify turns each ADDED or MODIFIED scenario into an acceptance test. A scenario whose THEN names no observable outcome ("works correctly", "is fast") ends up declared not testable or disputed as ambiguous, which costs a verify run and a clarify round. OpenSpec strict validation already requires WHEN and THEN steps, so the gap is what the steps say, not whether they exist.

## What Changes

- The OpenSpec draft and revision prompts ask that every scenario state its trigger and an outcome an automated test can observe through a public interface (command output, exit code, files, refs, API responses), with concrete values instead of vague qualities.
- No new check or gate: verify's not-testable declarations and disputes stay the backstop.

## Capabilities

### Modified Capabilities

- `spec-frameworks/openspec`: the draft and revision prompts ask for testable scenarios.

## Impact

- `packages/adapters/spec-egm-openspec/src/index.ts` prompts and tests.
