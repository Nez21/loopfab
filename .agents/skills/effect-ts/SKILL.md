---
name: effect-ts
description: How to write, review and test Effect 4 code in the loopfab monorepo. Use this whenever you add or change TypeScript in packages/, apps/ or tooling/ that imports from `effect` or `@effect/*` — services, Layers, typed errors, Schema decoding, Scope and resource cleanup, Streams, or @effect/vitest tests — even when the request never says "Effect".
---

# Effect in loopfab

loopfab is written on Effect 4 (`effect` pinned exactly in the `catalog` of `pnpm-workspace.yaml`). Effect 4 renamed and removed a lot of Effect 3 API, so memory of Effect 3 is the main source of wrong code here.

## 1. Learn the API from the installed package

Read `node_modules/effect/AGENTS.md` completely before writing Effect code. It ships with the installed version, so it matches this repo. Open the `ai-docs/src/**` example it links for the topic you are working on (services, errors, resources, streams, testing, child processes, CLI).

When the guide doesn't cover an API, search the source rather than guessing:

```sh
rg -n '^export const timeoutOrElse' node_modules/effect/src/Effect.ts
rg -n -A 30 '^export const runCollect' node_modules/effect/src/Stream.ts
```

Prefer what the guide and source say over this skill if they ever disagree, and tell the user so the skill gets fixed.

## 2. Effect 3 habits that break here

Checked against 4.1.5. Confirm in `node_modules/effect/src` after a version bump.

| Effect 3 habit                        | Effect 4                                                                                |
| ------------------------------------- | --------------------------------------------------------------------------------------- |
| `Context.Tag` / `Effect.Service`      | `class X extends Context.Service<X, Shape>()('@loopfab/<pkg>/X') {}`                    |
| `Effect.catchAll`                     | `Effect.catch`; `Effect.catchCause` for the full cause                                  |
| `Effect.timeoutFail(...)`             | `Effect.timeoutOrElse(self, { duration, orElse })`                                      |
| `Stream.runCollect` returns a `Chunk` | it returns an array                                                                     |
| `Schema.decodeUnknown`                | `Schema.decodeUnknownEffect(schema, { onExcessProperty: 'error' })`                     |
| `@effect/platform` imports            | merged into `effect`; only `@effect/platform-node`, `@effect/vitest` etc. stay separate |

## 3. loopfab rules

**Shape of a package**

- A port or library entry point is a `Context.Service`. Its key is `'@loopfab/<folder>/<Name>'`.
- Adapters are Layers. Only `apps/*` picks and provides concrete Layers; libraries and stations take the service from context.
- Anything that talks to an SDK, a binary or the host sits behind a small internal interface (see `SdkPort` in `packages/sandbox/src/core.ts`), so the logic runs against a fake in unit tests.
- Ship a fake Layer from `src/testing.ts`, exported as `./testing`, when other packages will need to test against the service.

**Errors**

- Every failure the caller might handle is a tagged error with the data needed to act on it (which VM, which step, exit code, capped stderr). Never fail with a bare string or `Error`.
- New code follows the upstream guide: `Schema.TaggedError`. `packages/sandbox` uses `Data.TaggedError`; leave it unless asked to migrate it.
- Don't put secrets in error messages. Use `Redacted` for secret values in schemas and scrub them from SDK messages before wrapping.

**Input**

- Decode anything from outside the process (CLI args, files, agent output, SDK results you don't trust) with a strict Schema and `onExcessProperty: 'error'`. Do cross-field checks after decoding, as plain code that fails with the package's invalid-input error.

**Resources**

- Anything that must be cleaned up (VMs, processes, temp folders, file handles) is acquired with `Effect.acquireRelease` and lives in a `Scope`. Release must not fail: log a warning and carry on.
- Long or interactive output is a `Stream`. A consumer that stops early, or an interrupted scope, must stop the underlying process.

**Style the linter enforces** (`pnpm lint`)

- No comments unless someone asks for one; names carry the meaning.
- No identifiers shorter than two characters except `_` and the type parameters `A`, `E`, `R`. No abbreviations that `unicorn-js/name-replacements` lists (`env`, `args` and `cwd` are allowed).
- `.ts` extensions, `#/…` inside a package, the package name across packages, never `../`.
- `unicorn/no-array-method-this-argument`, `prefer-top-level-await`, `max-nested-calls` and `unicorn-js/prefer-await` are off because they misfire on Effect. Write the normal Effect form; don't restructure code to please a rule.

## 4. Tests

- Use `@effect/vitest`: `it.effect` for effects (it provides a `Scope` and the test clock), `it.live` when real time must pass.
- Provide fakes with `Effect.provide(fake.layer)`; assert on what the fake recorded, not on log text.
- Tests never reach the network, KVM or a real agent binary. Real-VM checks go in an opt-in smoke test gated by an env var, as in `packages/sandbox/src/__tests__/smoke.test.ts`.

## 5. Before you finish

Run `pnpm nx typecheck @loopfab/<name>` and `pnpm nx test @loopfab/<name>` while working, and `pnpm check` at the end. The `@effect/language-service` plugin in `tsconfig.base.json` reports Effect-specific mistakes (floating effects, missing `yield*`) in the editor only; plain `tsc` and `pnpm check` don't run it, so read its diagnostics when your editor or LSP shows them.
