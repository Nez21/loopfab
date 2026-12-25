## 1. Diagram

- [x] 1.1 Move the drawing code to `apps/cli/src/workflow-diagram.ts` and draw the main path, merged routes, return nodes and the `start` node; verify with unit tests for `fix`, `feature`, a workflow with its own step names and two reviews in a row, a shortcut to `done`, a self-loop, a workflow that cannot reach `done` and an unreachable step, including that no drawn arrow closes a loop
- [x] 1.2 Add the short labels, gate paths with escaping and the colours by kind; verify with unit tests for `repair`, a gate with three paths and a path with quotes
- [x] 1.3 Show the questions of spec steps; verify with unit tests for `feature` with the default limit and with `spec.maxQuestionRounds: 0`, and that `fix` has no node for the user

## 2. Themes

- [x] 2.1 Add `--theme auto|light|dark` to `loopfab workflow show`; verify with unit tests per theme and process tests that `--theme` without `--mermaid` exits 2 with an empty stdout and that an unknown theme is rejected with the known ones
- [x] 2.2 Render `feature`, `fix` and a workflow with a path gate in all three themes with Mermaid, once by hand; verify that each one parses and that arrows and labels are readable on the matching background

## 3. Docs and checks

- [x] 3.1 Update `apps/cli/AGENTS.md`, the `--mermaid` comment in `examples/full/.loopfab/config.yaml` and `CHANGELOG.md`; verify that `examples.test.ts` passes
- [x] 3.2 Verify that `pnpm check` exits 0
