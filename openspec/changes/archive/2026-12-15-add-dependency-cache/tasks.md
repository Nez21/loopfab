## 1. Config

- [x] 1.1 Add the `dependencies:` schema to `apps/cli/src/config.ts`, with required fields, absolute `cache` folders, `changes` defaulting to `approve` and `agentNetwork` false by default
- [x] 1.2 Add `build.protected` (path globs, empty by default)
- [x] 1.3 Tests for a full section, a missing fetch command, a relative cache folder, an unknown `changes` value, no section, and `build.protected` that is not a list

## 2. Prepared workspace

- [x] 2.1 In `packages/sandbox/src/workspace.ts`, fill a non-empty `/work` with `git init`, a fetch from `/source` and `checkout --force --detach`; no remote and hooks off
- [x] 2.2 Tests: ignored `node_modules` kept, a differing tracked file overwritten, a missing commit fails cleanly

## 3. Dependencies package

- [x] 3.1 Create `packages/dependencies` (`@loopfab/dependencies`) with Nx project, tsconfig and knip settings
- [x] 3.2 Key a commit from git: sorted `path NUL blob-id LF` lines of files matching `key`; refuse no matches
- [x] 3.3 Fetch VM: image, `fetch.allow` egress, no credential, clone, marker, command with timeout, export the newer regular files under `cache` as a tar
- [x] 3.4 Host cache `~/.cache/loopfab/dependencies/<image-digest>/<key>.tar` with temp-file rename; reuse a cached bundle
- [x] 3.5 Check bundle entries on the host: regular files under `cache` only
- [x] 3.6 Apply a bundle in a VM before its command
- [x] 3.7 Tests with a fake sandbox: key stability, cache hit, fetch failure, refused paths

## 4. Protected paths and dependency changes

- [x] 4.1 Replace the `PROTECTED` regex in `packages/stations/build/src/intake.ts` with the configured globs, plus the key globs when `changes` is `deny`; keep `.loopfab/` and the fixed folder
- [x] 4.2 List changed key files in the build outcome and run record
- [x] 4.3 Build the protected-file sentence in the build prompt and `repair.ts` from config instead of the fixed manifests-and-lockfiles text
- [x] 4.4 Workflow: after a build step publishes with changed key files under `approve`, wait as a gate (exit 6, `--answers`), route `yes` onward and revise the build with any other reply
- [x] 4.5 `loopfab build` and `loopfab status <id>` show changed dependency files
- [x] 4.6 Tests for each scenario, including a `Cargo.lock` key with `deny` and an unconfigured `package.json`

## 5. Stations

- [x] 5.1 Build: get and apply the candidate's delta before the check; a fetch failure is a check failure with diagnostics for the repair turn
- [x] 5.2 Build: apply the base's delta to the agent VM; add `fetch.allow` to agent egress when `agentNetwork` is true
- [x] 5.3 Verify: apply each tree's delta to its acceptance VM; a fetch failure makes that run unusable (head: blocked, base: base-unusable)
- [x] 5.4 Station tests for each scenario

## 6. This repository

- [x] 6.1 `images/loopfab-dev`: install the base workspace into `/work` in the fetch layer
- [x] 6.2 `.loopfab/config.yaml`: add `dependencies:` for pnpm (manifests, lockfile and workspace file as key files under `approve`), `build.protected` with the rest of the old list plus `**/project.json`, and `--trust-lockfile` in the check command; update `examples/full/.loopfab/config.yaml`
- [x] 6.3 Update the CLI `AGENTS.md` and CHANGELOG, marking the protected-path change as breaking

## 7. Smoke

- [x] 7.1 Run the build station on a candidate that adds a library, with a fresh image, and record the timings
  - 2026-12-15, `loopfab-dev@sha256:d3dde370…`, candidate adds `kleur@4.1.5` to `@loopfab/cli` (`packages/dependencies` smoke test, `LOOPFAB_DEPENDENCIES_SMOKE=1`): fetch VM 217 s (mostly pnpm's registry verification), cached second call 0.0 s, clone into the baked `/work` 1.3 s, unpack 0.0 s, offline `pnpm install --trust-lockfile` plus `require('kleur')` 0.9 s (`+1 (100% reused)`). Run without an agent turn; a full `loopfab build` needs a model key.
- [x] 7.2 `pnpm check`
