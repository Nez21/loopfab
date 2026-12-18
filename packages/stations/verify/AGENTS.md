# @loopfab/verify

Verifies a built change with acceptance tests the builder cannot see; the host computes the verdict from JUnit, never from an exit code. The CLI and the workflow step come in later changes.

- Depends on `@loopfab/attempt`, `@loopfab/contracts`, `@loopfab/sandbox` and `effect` (`type:station`).
- `scenarioToken` names a scenario `sc:<8 hex>` from the SHA-256 of its capability, requirement and scenario name, each trimmed with whitespace collapsed. Tests carry the token in their name; `junit.ts` matches the last token and keeps the worst result per token.
- `planAcceptance` turns the spec port's scenarios into one item per scenario with a digest over the items sorted by token. Clashing tokens refuse the plan with `AcceptancePlanError`. The station runs `Spec.scenarios(id).command` in an offline VM of the agent image; it never parses spec Markdown.
- `runVerify` (`station.ts`): the agent adds test files on top of the build head. `intake.ts` accepts only new regular files under `acceptance.paths`, with no whitespace or shell characters in the path and no runner configuration. Each attempt uses its own scratch Git storage.
- `run.ts` lays the files over the base and head trees and runs each in a fresh offline check VM with `LOOPFAB_TEST_FILES` (space-separated) and `LOOPFAB_JUNIT`, exporting the JUnit file before the VM stops.
- `declaration.ts` parses `.loopfab-verify/not-testable.md` and `.loopfab-verify/preserved.md` (`- [sc:…] reason`, known tokens once, reason 1–500 characters); a token in both rejects the candidate. Neither file is published; both are frozen in the run record.
- `verdict.ts` holds the base/head verdict table and the outcome precedence. Missing or weak items use the repair turns in the same session. A preserved item that passes on base and head is `pass` with reason `preserved`.
- Tests are published to `loopfab/verify/<id>` and frozen: a new head with the same plan digest reruns them on head only, with the stored base results and no agent turn.
- When `VerifyInput.conformance` names a spec change folder that exists at head, one `verify-conformance` turn (`conformance.ts`) runs after the head run of the final attempt or frozen rerun. It gets `diff.patch` (empty over 1 MiB), `files.json` and `scenarios.json` in `/tmp/loopfab-verify-input` and writes `/tmp/loopfab-conformance.json`. A quoted line that is not found drops the finding. A critical or high finding makes the outcome `failed`; medium and low ones are only reported. A missing report or a failed turn records `not-checked` and leaves the outcome alone; quota pauses verify.
- The run record lives in the `verify` namespace (`journal.ts`); the same finished head returns the recorded outcome and a quota pause resumes.
- `smoke.test.ts` runs real microVMs with a scripted agent when `LOOPFAB_VERIFY_SMOKE=1` and `LOOPFAB_VERIFY_SMOKE_IMAGE` names a cached image with node.
