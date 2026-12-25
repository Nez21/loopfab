# Tasks

## 1. Conditional gates

- [x] 1.1 Export the path matcher from `@loopfab/build`. Verify: a unit test covers a glob, `folder/`, a dotfile and a similar name.
- [x] 1.2 Accept `when.paths` on gates and resolve its groups while decoding. Verify: config tests for a group, an unknown group, an empty list, and `when` on a stage step.
- [x] 1.3 Refuse loops without a stage. Verify: tests for two conditional gates, an archive step that routes to itself, a loop through a build, and an unconditional gate that routes to itself.
- [x] 1.4 Decide a conditional gate in the runner. Verify: workflow tests for a match, no match, a deleted file, a renamed file, a match from an earlier build, and a paused gate that is answered.
- [x] 1.5 Show the matching files and `skipped` in `status` and `evidence`. Verify: a test for each command.
- [x] 1.6 Document `when` in `examples/full/.loopfab/config.yaml`, with a conditional gate after the review in `gated`. Verify: `examples.test.ts` checks its resolved paths.

## 2. Workflow commands

- [x] 2.1 Read and decode the worktree config, with the note about `HEAD`. Verify: tests for a missing file, an uncommitted edit, a file over 64 KiB, a symbolic link and a folder outside Git.
- [x] 2.2 Add `workflow check` with its warnings. Verify: a test per warning, one for several problems at once, and one that the full example gives no warning.
- [x] 2.3 Add `workflow show` as a list and as text. Verify: tests for the list, an extended workflow and an unknown name.
- [x] 2.4 Add `--mermaid`. Verify: a test of the output for `fix`, and both built-in diagrams parse with Mermaid once by hand.
- [x] 2.5 Describe both commands and `when` in `apps/cli/AGENTS.md`. Verify: it names the module that holds each.

## 3. Release

- [x] 3.1 Add the `CHANGELOG.md` entries, with the refused loops marked breaking, and run `pnpm check`. Verify: it exits 0.
