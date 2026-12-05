# Tasks

## 1. Workspace package

- [x] 1.1 Scaffold private `packages/contracts` with the workspace's source exports, `type:lib` tag, package `AGENTS.md`, and test and typecheck setup. Use the existing Effect catalog entry as the only runtime dependency; verify pnpm resolves `@loopfab/contracts` as a workspace package.

## 2. Work items

- [x] 2.1 Implement and export the strict `WorkItem` schema, Markdown decoder, and typed decode error as designed. Document the accepted input with a README example and run focused Vitest cases for ID precedence, filename fallback, LF/CRLF body preservation, and invalid metadata, IDs, and empty bodies.

## 3. Agent turns

- [x] 3.1 Export the `Agent` service and tagged failures from the main entry point and the handler-backed fake Layer from `./testing`. Verify through the public entry points that a consumer can handle quota separately from other failures and interrupt an in-progress fake turn without converting interruption into a typed failure.

## 4. Integration checks

- [x] 4.1 Run `pnpm nx test @loopfab/contracts`, then `pnpm check`, and validate `add-agent-contracts` with `openspec validate add-agent-contracts --strict`.
