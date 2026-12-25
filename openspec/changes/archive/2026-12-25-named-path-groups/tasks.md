# Tasks

## 1. Folder globs in the build station

- [x] 1.1 Match a glob ending in `/` against the path and each folder above it. Verify: build tests for adding, modifying and deleting a skill, a hidden folder, and links at `.agents` and `.codex/skills`; published candidates that add `.codex/notes.md`, `.agents/skills-notes.md` and a skill folder below the root.
- [x] 1.2 Describe folder globs in the station's `AGENTS.md`, and the Codex probe in `packages/adapters/agent-codex/AGENTS.md`. Verify: the note names the command and the group to update.

## 2. Path groups in the config

- [x] 2.1 Add `paths:` and resolve `@name` in `build.protected` while decoding. Verify: config tests for a mixed list, `@types/**`, an unknown group, a nested reference and an invalid name.
- [x] 2.2 Add the built-in `agent-skills` group to the protected paths. Verify: config tests without a config, with other protected paths, with a replaced group, with `[]`, and with an explicit reference listed once.
- [x] 2.3 Document `paths:` in `examples/full/.loopfab/config.yaml` and `apps/cli/AGENTS.md`. Verify: `examples.test.ts` checks the resolved protected paths of the example.

## 3. Release

- [x] 3.1 Add the `CHANGELOG.md` entry, with the breaking default, and run `pnpm check`. Verify: it exits 0.
