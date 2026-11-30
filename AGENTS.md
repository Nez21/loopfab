# AGENTS.md

## Commands

- `pnpm check` is the definition of done: Nx runs `typecheck` and `test` for every package, then lint, format check, `syncpack lint && knip`, and Nx `build`.
- One package: `pnpm nx test @loopfab/<name>`. One file: `pnpm exec vitest run <path>.test.ts` from the package folder. `pnpm graph` opens the package graph.
- `pnpm fmt` rewrites formatting and `pnpm lint:fix` fixes lint. Run them instead of hand-formatting.

## Layout

Each package lives in one of these workspace folders and is named `@loopfab/<folder>`. Packages are planned one at a time; each package's own `AGENTS.md` states its purpose and what it may depend on.

| Folder                | Holds                                                                | Tag            | May depend on                              |
| --------------------- | -------------------------------------------------------------------- | -------------- | ------------------------------------------ |
| `packages/*`          | platform-neutral libraries                                           | `type:lib`     | `type:lib`                                 |
| `packages/stations/*` | one package per lifecycle stage                                      | `type:station` | `type:lib`                                 |
| `packages/adapters/*` | one package per agent, forge, state store, CI host or spec framework | `type:adapter` | `type:lib`                                 |
| `apps/*`              | runnable entrypoints; the only place that picks concrete adapters    | `type:app`     | `type:lib`, `type:station`, `type:adapter` |
| `tooling/*`           | repo-internal checks and scripts                                     | `type:tooling` | `type:lib`                                 |

- Each package sets its tag in `package.json` under `"nx": { "tags": [...] }`. Nx's `@nx/enforce-module-boundaries` rule, run by oxlint, rejects imports the table doesn't allow, and rejects agent SDK, forge client and CI library imports (`@openai/*`, `@anthropic-ai/*`, `@octokit/*`, `@actions/*`, `@gitbeaker/*`) in `type:lib` and `type:station` packages. The constraints live in `.oxlintrc.json`.
- TypeScript is pinned to 5.9, which can't resolve `#/` through `package.json` `imports`. `tsconfig.base.json` maps `#/*` with `paths`; Node resolves it at runtime through each package's `imports`, so keep the two in step.
- A new package needs `"private": true`, `exports` pointing at its `.ts` source, `typecheck` and `test` scripts, and a short `AGENTS.md`.

## Code conventions

- TypeScript runs through Node type stripping (`erasableSyntaxOnly`): no `enum`, `namespace` or parameter properties. Use `as const` objects and union types.
- Imports: `./file.ts` in the same folder, `#/…` elsewhere in the same package, and the package name across packages. Lint rejects `../`. Always write `.ts`, use `node:` for built-ins and `import type` for types.
- Internal packages ship source, not builds. Only apps are bundled.
- Shared dependency versions live in the `catalog` in `pnpm-workspace.yaml`; packages write `"catalog:"`.
- Write no comments unless someone asks for one. Let names, types and small well-named functions carry the meaning; put the reasons behind a design in the OpenSpec change or the commit message. Lint directives such as `// oxlint-disable-next-line <rule>` are the only exception.
- Decode external input with strict Effect Schema (`onExcessProperty: "error"`) at the boundary.
- Tests live in `__tests__/` next to the code they cover and use Vitest (`describe`, `it`, `expect`). Fixtures take the test context for cleanup, and the port conformance suites in `@loopfab/contracts/testing` are Vitest suites too. They never reach the network or a real agent binary.

## Effect

- Before writing Effect code, read `node_modules/effect/AGENTS.md` completely and open the `ai-docs` examples it links when a topic needs them. It ships with the installed version, so it matches the code here; older Effect 3 knowledge and outside docs often don't.
- When the guide doesn't cover an API, search `node_modules/effect/src`.
- The `effect-ts` skill in `.agents/skills/` adds the loopfab-specific rules.

## Boundaries

Do not do any of the following without explicit approval:

- **Dependency rules**: changing the tags table or the `depConstraints` in `.oxlintrc.json`.
- **Checks and CI**: weakening a lint rule, a test or `.github/workflows/` to make a change pass.
- **Dependencies**: adding one. Versions are pinned exactly, pnpm refuses releases younger than 7 days, and third-party Actions are pinned by commit SHA.
- **Reference repos**: agent-workflows, smartos-testkit and smartos-code-reviewer are references only. Don't copy code from them; capture the behaviour worth keeping as a test here.

## Documentation and commits

- Changes users can see update README.md and add a bullet under `## Unreleased` in CHANGELOG.md.
- Commits follow Conventional Commits with a required scope: the package folder name, or `repo`, `ci`, `deps`.
