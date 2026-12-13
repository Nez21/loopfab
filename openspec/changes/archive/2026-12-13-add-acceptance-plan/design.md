## Context

The verification research (`.ignore/research/reports/Verification kinds for agent built code.md`) settles on host-computed acceptance verdicts: a verify agent writes one test per scenario, the host runs them on base and head, and matches JUnit test cases to scenarios. That needs a frozen list of scenarios and a stable name for each that fits in a test title. The adapter AGENTS.md requires the OpenSpec CLI to run in the guest, never on the host.

## Goals / Non-Goals

**Goals:**

- List a change's ADDED and MODIFIED scenarios through the spec port without parsing OpenSpec Markdown in loopfab.
- A short token per scenario that survives Vitest's `>` name joining and is checked for uniqueness.
- A plan digest so later rounds can prove they use the same plan.

**Non-Goals:**

- Running the command in a VM, matching tests to tokens, verdicts and the record. They belong to `add-verify-station`.
- Remapping tokens across RENAMED requirements. Tests are written after the rename within one change; remapping only matters once acceptance tests are kept across changes.

## Decisions

- **Port shape.** `scenarios(id)` returns `{ command, read }`, where `read(output)` decodes the command's output. This mirrors `check`/`problems` and keeps the CLI in the guest. The station will run `command` in an offline VM on the published spec commit.
- **OpenSpec source.** `openspec show <id> --type change --json --deltas-only` already resolves each delta's requirement and its scenarios with `rawText`. Only `deltas[].spec`, `operation` and `requirement.{name, scenarios[].{name, rawText}}` are decoded. An `unknown_item` status or an exit code other than 0 is a `SpecError`.
- **Which scenarios.** ADDED and MODIFIED give their requirement's scenarios. REMOVED and RENAMED give none. A MODIFIED requirement carries its full scenario list, so unchanged scenarios of a modified requirement are planned too; the base run in the verify station is what separates them.
- **Token.** `sc:` plus the first 8 hex digits of SHA-256 over `capability`, `requirement` and `scenario`, each trimmed with whitespace collapsed, joined by a newline. 32 bits keep the token short; the plan refuses a clash instead of widening the token.
- **Plan.** Items keep the delta order and carry `id`, `capability`, `requirement`, `scenario`, `operation` (`added` or `modified`) and `text`. `digest` is `sha256:` over the items sorted by id. A clash fails with `AcceptancePlanError` listing each token and the scenarios that share it. An empty plan is allowed; the station decides what it means.
- **Package.** The plan lives in a new `@loopfab/verify` station package so the later station code sits next to it. It depends on `@loopfab/contracts` and `effect` only.
