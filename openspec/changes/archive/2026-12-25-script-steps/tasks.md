# Tasks

## 1. Script station

- [x] 1.1 Move `checkDependencies` from `packages/stations/build` to `packages/attempt` with no change in behaviour; the build station tests and `pnpm nx run-many -t typecheck` pass.
- [x] 1.2 Add `packages/stations/script` with `runScript` and an `AGENTS.md`; tests with the fake sandbox and a real Git repository cover exit 0, another exit code, a timeout, a VM that cannot start, allowed hosts and none, a failed dependency fetch, and unchanged branches.

## 2. Configuration

- [x] 2.1 Accept `script` steps in `apps/cli/src/workflow.ts`, with traits and routes; config tests cover every key, a full step added to an extended workflow, and each refusal in `specs/cli/config`.
- [x] 2.2 Resolve the image, timeout, resources and hosts of a script step; tests cover the defaults and `--check-image`.

## 3. Workflow runs

- [x] 3.1 Run script steps in `workflow-run.ts` and record the outcome and exit code; tests cover `passed`, nothing built, `maxRuns`, `maxSteps`, and a rerun after a station failure.
- [x] 3.2 Send failures to the next feedback build; tests check the prompt after an exit code, a timeout and a failed fetch, and that `passed` keeps the feedback.
- [x] 3.3 Show script steps in the summary, `status` and `evidence`; tests cover an unrouted failure and a run without script steps.

## 4. Workflow tools and docs

- [x] 4.1 Show script steps in `workflow show` and the diagram; tests cover the main path, long and multi-line commands and escaping, and Mermaid renders one such workflow in all three themes.
- [x] 4.2 Add an `audited` workflow to `examples/full/.loopfab/config.yaml` with the notes on hosts, repairs and `maxSteps`; `examples.test.ts` covers it. Update `apps/cli/AGENTS.md`.
- [x] 4.3 Run a real script step in a microsandbox VM, once closed and once with an allowed host, and record what was run and seen.
  - Seen on 2026-12-25 with `loopfab run` in a trial repository: the closed step could not reach `registry.npmjs.org` and ended `failed` (exit 3), and its change to `README.md` was dropped. The step that allowed `registry.npmjs.org:443` got status 200 from it and was blocked from `example.com`. Both ran on the published build commit.
- [x] 4.4 Add the `CHANGELOG.md` entry; `pnpm check` exits 0.
