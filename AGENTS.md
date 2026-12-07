# AGENTS.md

## Working

- Before editing a package, read its `AGENTS.md`.
- Make the smallest change that does what was asked. Leave code you weren't asked to touch as it is.
- A bug fix comes with a test that fails without the fix.
- Run the narrowest test first, then `pnpm check`. When you report back, name the checks you ran and any you couldn't run.
- If a request is ambiguous or contradicts a spec, ask instead of guessing.

## Commands

- `pnpm check` is the definition of done: Nx runs `typecheck` and `test` for every package, then lint, format check, `syncpack lint && knip`, and Nx `build`.
- One package: `pnpm nx test @loopfab/<name>`. One file: `pnpm exec vitest run <path>.test.ts` from the package folder. `pnpm graph` opens the package graph.
- `pnpm fmt` rewrites formatting and `pnpm lint:fix` fixes lint. Run them instead of hand-formatting.

## OpenSpec

- `openspec/specs/` describes how the system behaves today. Read the specs for an area before changing it.
- A change in behaviour goes through `openspec/changes/<name>/`: propose, apply, verify, then archive, which merges its spec deltas into `openspec/specs/`.
- Refactors, tests, tooling and docs that leave behaviour unchanged don't need a change.

## Layout

Each package lives in one of these workspace folders and is named `@loopfab/<folder>`. Packages are planned one at a time; each package's own `AGENTS.md` states its purpose and what it may depend on.

| Folder                | Holds                                                             | Tag            | May depend on                              |
| --------------------- | ----------------------------------------------------------------- | -------------- | ------------------------------------------ |
| `packages/*`          | platform-neutral libraries                                        | `type:lib`     | `type:lib`                                 |
| `packages/stations/*` | one package per lifecycle stage                                   | `type:station` | `type:lib`                                 |
| `packages/adapters/*` | one package per agent, state store or spec framework              | `type:adapter` | `type:lib`                                 |
| `apps/*`              | runnable entrypoints; the only place that picks concrete adapters | `type:app`     | `type:lib`, `type:station`, `type:adapter` |
| `tooling/*`           | repo-internal checks and scripts                                  | `type:tooling` | `type:lib`                                 |

- Each package sets its tag in `package.json` under `"nx": { "tags": [...] }`. Nx's `@nx/enforce-module-boundaries` rule, run by oxlint, rejects imports the table doesn't allow, and rejects agent SDK, forge client and CI library imports (`@openai/*`, `@anthropic-ai/*`, `@octokit/*`, `@actions/*`, `@gitbeaker/*`) in `type:lib` and `type:station` packages. The constraints live in `.oxlintrc.json`.
- A new package needs `"private": true`, `exports` pointing at its `.ts` source, `typecheck` and `test` scripts, and a short `AGENTS.md`.

## Code conventions

- TypeScript runs through Node type stripping (`erasableSyntaxOnly`): no `enum`, `namespace` or parameter properties. Use `as const` objects and union types.
- Imports: relative paths inside a package and the package name across packages. Always write `.ts`, use `node:` for built-ins and `import type` for types.
- Internal packages ship source, not builds. Only apps are bundled.
- Shared dependency versions live in the `catalog` in `pnpm-workspace.yaml`; packages write `"catalog:"`.
- Write no comments unless someone asks for one. Let names, types and small well-named functions carry the meaning; put the reasons behind a design in the OpenSpec change or the commit message. Lint directives such as `// oxlint-disable-next-line <rule>` are the only exception.
- Write code in its normal form. If a lint rule misfires on it, raise the rule instead of reshaping the code.

## Effect

- Before writing Effect code, read `node_modules/effect/AGENTS.md` completely and open the `ai-docs` examples it links when a topic needs them. It ships with the installed version; Effect 3 knowledge and outside docs often don't match. When the guide doesn't cover an API, search `node_modules/effect/src`.
- Effect 3 habits that break: services are `Context.Service` classes (not `Context.Tag` or `Effect.Service`), `Effect.catch` replaces `catchAll`, `Effect.timeoutOrElse` replaces `timeoutFail`, decoding is `Schema.decodeUnknownEffect`, `Stream.runCollect` returns an array, and `@effect/platform` is merged into `effect`.
- A library's entry point is a `Context.Service` keyed `'@loopfab/<folder>/<Name>'`. Adapters are Layers, and only `apps/*` provides concrete ones.
- Calls to an SDK, a binary or the host sit behind a small internal interface, like `SdkPort` in `packages/sandbox/src/core.ts`, so unit tests run against a fake. A package that others test against exports a fake Layer from `./testing`.
- Failures a caller might handle are tagged errors that carry what the caller needs to act on. New code uses `Schema.TaggedError`; `packages/sandbox` keeps `Data.TaggedError`. Hold secrets as `Redacted` and keep them out of error messages.
- Decode external input with strict Effect Schema (`onExcessProperty: "error"`) at the boundary.
- Acquire anything that needs cleanup with `Effect.acquireRelease` inside a `Scope`. Release never fails; it logs a warning and carries on. When a stream's consumer stops early, the process behind it stops too.

## Tests

- Tests live in `__tests__/` next to the code they cover and use Vitest with `@effect/vitest`: `it.effect` provides a `Scope` and the test clock, and `it.live` runs on real time. Fixtures take the test context for cleanup.
- Default tests never reach the network, KVM or a real agent binary. Checks against a real host go in an opt-in smoke test gated by an env var, like `packages/sandbox/src/__tests__/smoke.test.ts`.

## Boundaries

Do not do any of the following without explicit approval:

- **Dependency rules**: changing the tags table or the `depConstraints` in `.oxlintrc.json`.
- **Checks and CI**: weakening a lint rule, a test or `.github/workflows/` to make a change pass.
- **Dependencies**: adding one. Versions are pinned exactly, pnpm refuses releases younger than 7 days, and third-party Actions are pinned by commit SHA.

## Documentation and commits

- Do not edit `README.md` without explicit user approval. Keep changelog entries and requirements out of the README.
- `examples/` holds annotated `.loopfab/` examples, and `full/.loopfab/config.yaml` documents every config field. When code changes a config key, its default, flag or environment variable, a workflow step kind or outcome, or the review rule format, update `examples/` in the same commit. `apps/cli/src/__tests__/examples.test.ts` decodes them and checks the documented defaults.
- Add an entry under `## Unreleased` in `CHANGELOG.md` only for user-facing features or bug fixes. Keep internal changes out of the changelog and put requirements in OpenSpec.
- Commits follow Conventional Commits with a required scope: the package folder name, or `repo`, `ci`, `deps`.
- Commit on your own once a piece of work is verified (`pnpm check` passes and any OpenSpec change is archived): one commit per change, without asking first. Do not amend, rewrite or push history unless asked.
