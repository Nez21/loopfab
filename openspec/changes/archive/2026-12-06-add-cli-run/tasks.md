# Tasks

## 1. App

- [x] 1.1 Add `apps/cli` with `@effect/platform-node`, the `run` command, preflight, report and exit codes. Verify with unit tests against temporary Git repositories and a fake build.
- [x] 1.2 Add an opt-in end-to-end smoke behind `LOOPFAB_CLI_SMOKE=1` that runs the real command on a fixture repository. Verify it publishes a branch against a real Responses API endpoint.

## 2. Wrap-up

- [x] 2.1 Document the command in `apps/cli/AGENTS.md`. Run `openspec validate add-cli-run --strict` and `pnpm check`.
