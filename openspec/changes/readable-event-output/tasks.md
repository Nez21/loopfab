# Tasks

## 1. Human event layout

- [x] 1.1 Add invocation-local work item headings and compact prefixes in `apps/cli/src/output.ts`. Verify stdout for matching and distinct steps, missing labels, interleaved turns, step-local numbering and labelled reviewers in `apps/cli/src/__tests__/output.test.ts`.
- [x] 1.2 Add transcript markers, shell wrapper shortening, continuation indentation and the five-line result limit. Verify exact stdout for multiline messages and command results, missing exit codes, literal controls, managed secrets and neutralized GitHub Actions commands. Preserve existing JSON expectations.

## 2. Stream colors and documentation

- [x] 2.1 Pass the destination stream to `styleText` and style human prefixes, transcript lines and failure tokens. Verify ANSI output on a color-capable stream, on pipes with and without `FORCE_COLOR`, with `NO_COLOR`, and for the stage success and failure cases in `apps/cli/src/__tests__/output.test.ts`.
- [x] 2.2 Describe the default human format and color behavior in `apps/cli/AGENTS.md` and add the user-facing entry under `## Unreleased` in `CHANGELOG.md`. Check the documented examples against the human stdout fixtures.

## 3. Verification

- [x] 3.1 From `apps/cli`, run `pnpm exec vitest run src/__tests__/output.test.ts`. Then run `pnpm check` from the repository root to verify the renderer, existing JSON behavior and CLI integration.
