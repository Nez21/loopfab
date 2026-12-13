## Context

`add-acceptance-plan` gave `Spec.scenarios(id)` and `planAcceptance`. The research report (`.ignore/research/reports/Verification kinds for agent built code.md`) and the spikes (`.ignore/research/spikes/verify-spikes-2026-12-13.md`) settle the shape: a separate agent writes the tests after the first build, the host runs them on base and head, and matches JUnit test cases to scenarios by token. The user accepted the proposed answers: the command comes from configuration, tests carry `[sc:<8hex>]`, every test also runs on base, and `failed` will route to a feedback build in `add-verify-step`.

The build and archive stations already provide what this needs through `@loopfab/attempt`: agent sessions with checkpoints, candidate bundles, scratch Git storage, offline check VMs, compare-and-swap branch publishing and run records.

## Goals / Non-Goals

**Goals:**

- A host-computed verdict per scenario from base and head JUnit results.
- Tests the builder never sees, which do not change once accepted.
- Cheap re-verification of a later build commit.

**Non-Goals:**

- CLI, configuration and workflow wiring (`add-verify-cli`, `add-verify-step`).
- Regression across the whole suite, `not-testable` items, disputes and `stalled`.
- Go's `sc_<hex>` token form and runner-specific detection.

## Decisions

- **Entry point.** `runVerify(input)`, like `runBuild` and `runArchive`. The input extends `AttemptInput` with `head`, `checkImage`, `acceptance { command, paths, timeoutMs, resources }` and `maxRepairs`. Attempt helpers get `{ ...input, base: head }`, so the agent works on the build commit and its candidate is diffed against it.
- **Planning.** The change folder comes from `Spec.implementation(id).directory`. When it is absent at head the outcome is `skipped`. Otherwise the station runs `Spec.scenarios(id).command` in a fresh offline VM of the agent image on the build commit and plans the result. An empty plan is `skipped`. A command failure, unreadable output or clashing tokens end with `plan-failed` and a detail.
- **Agent turn.** The prompt lists each item's token, capability, requirement, scenario and text, the allowed paths and the command. It tells the agent to put the token in the name of the test itself (not a `describe`), one token per test, to derive every assertion from the THEN clause and to add files only.
- **Add-only check.** Every changed path must be added (no modify, delete or rename), be a regular file, match one of `acceptance.paths`, have no whitespace or shell characters (so `$LOOPFAB_TEST_FILES` is safe unquoted), and not be runner configuration: a basename starting with `.`, `conftest.py`, `package.json`, `pytest.ini`, `tox.ini` or containing `.config.`. A violation, or no changes at all, uses a repair turn; when none is left the outcome is `invalid-candidate` with the path.
- **Runs.** The accepted files are laid over the base tree and over the head tree in scratch Git storage. Each tree runs in its own fresh offline VM of the check image with `LOOPFAB_TEST_FILES` (the paths, space-separated, so a command can use it unquoted) and `LOOPFAB_JUNIT=/tmp/loopfab-junit.xml`. The JUnit file is exported (at most 4 MiB) before the VM stops. A run is `blocked` when it times out, writes no or unreadable JUnit, or exits non-zero without a failing or erroring test case.
- **JUnit.** A small reader in the station handles elements, attributes, the five entities, numeric references, CDATA, comments and declarations; it needs no new dependency. A test case's state is `error` > `failure` > `skipped` > `pass` by its children. Its token is the last `[sc:<8hex>]` in its `name`, which survives Vitest's `describe > it` names. Several cases with one token combine to the worst state.
- **Verdicts.** Per item, from base and head:

  | Head        | Base                    | Verdict                         |
  | ----------- | ----------------------- | ------------------------------- |
  | run blocked | any                     | `blocked`                       |
  | no case     | any                     | `missing`                       |
  | skipped     | any                     | `inconclusive` (skipped)        |
  | fail        | pass                    | `fail` (regression)             |
  | fail        | other                   | `fail`                          |
  | pass        | fail or no case         | `pass`                          |
  | pass        | pass, added scenario    | `inconclusive` (passes on base) |
  | pass        | pass, modified scenario | `pass` (passes on base)         |
  | pass        | skipped or run blocked  | `inconclusive`                  |

  A case on base with no token match counts as "no case", which is what a file that fails to load on base produces. Tokens on head that match no item are reported as orphans and change nothing.

- **Outcome.** `failed` when any item fails, else `blocked` when any is blocked, else `inconclusive` when any is missing or inconclusive or none passed, else `passed`. A failure message is the case's `message` attribute, cut to 500 characters, never the test body, so a later feedback build cannot read the test source from it.
- **Repairs.** Missing and inconclusive items, and an invalid candidate, continue the same agent session with the item ids, reasons and failure messages, up to `maxRepairs` (default 1 in the CLI). Each repair captures a new candidate from a checkpoint, as build does. Failing and blocked items never trigger a repair.
- **Freezing and publishing.** After the last round the accepted files are committed on top of the build commit and published as `loopfab/verify/<id>`, created when absent and moved with compare-and-swap from the recorded commit otherwise. The record keeps the files' paths and blobs. A later run with the same base and plan digest and a different head lays the frozen files over the new head, reuses the recorded base results and runs no agent. A frozen file whose path already exists at the new head blocks the run. A different base or plan digest starts a new record.
- **Record.** Namespace `verify`, `progress.json` version 1: `base`, `planDigest`, `plan`, `tests` (commit and files, or null), `baseResults`, `rounds` (head, item verdicts, orphans, outcome), `pending` prompt, plus the session and checkpoint through the record writer. JUnit files are stored as `junit/<round>-base.xml` and `junit/<round>-head.xml`. The same head with a finished record returns the recorded outcome; a quota pause resumes the agent session.
- **Other outcomes.** `quota` pauses the record; `agent-error` finishes it; `branch-conflict` when the verify branch moved.
