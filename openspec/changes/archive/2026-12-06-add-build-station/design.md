# Design

## Context

`@loopfab/contracts` supplies `WorkItem` and the provider-neutral `Agent`. `@loopfab/sandbox` owns VM lifecycle, bounded command output, process stop, and guest clone, commit, and bundle export. The Codex adapter binds to an already prepared VM, so the station needs a VM-to-Agent factory supplied by the app, not a dependency on `agent-codex`.

## Goals / Non-Goals

**Goals:** One typed Effect operation from a resolved base commit to a local outcome, with host-owned Git refs and independent agent and check scopes.

**Non-Goals:** No generic engine, workflow engine, report-file format, dependency installation, or provider/CLI configuration in the station.

## Decisions

### The station takes trusted inputs; the app binds the provider

Take the repository location, resolved base commit, decoded work item, commit identity, trusted check command and finite deadline, and separate agent/check VM inputs. The app supplies a factory that binds the `Agent` to the prepared VM. The station owns both VM scopes and the handoff, and constructs the check VM spec itself from a compatible image and its source mount. It does not forward the agent VM's environment, secret, mounts, or network policy. Use outcome tags for user-facing dispositions and typed failures for host/runtime errors; leave caller interruption alone.

### Keep untrusted Git data out of the host checkout and index

Use a scoped scratch directory and a bare Git repository seeded from the selected base, with a scoped ref that makes the base reachable. Mount only that source in the agent VM, read-only. Run the turn, stop remaining guest processes, and use the existing workspace helpers to capture and export a bounded, single-ref bundle. Dispose of the agent VM before starting the check.

Inspect the bundle's advertised refs, verify it, and fetch only the expected ref into the scratch repository with object checking. Require exactly one parent equal to the fixed base. Inspect tree entries with Git plumbing, using NUL-delimited output and an explicit mode allowlist. Use argv-based Git calls with hooks, inherited Git overrides, and incidental fetch updates disabled. Do not check out agent-supplied data on the host. Direct fetch into the caller's repository would expose its object store to unvalidated input, so it is not the intake path.

### Reject protected changes before filtering ignored additions

Compare protected path entries against the base before filtering, including modes, additions, deletions, and names on both sides of a rename. Use a fixed M1 list at any depth: `package.json`, common Node lockfiles (`package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`, `bun.lockb`), `tsconfig*.json`, `.oxlintrc.json`, and `*.config.*`. Reject rather than overlay modified files; otherwise the check could pass on a tree different from the one published.

For new paths only, use Git's ignore matcher against tracked, regular `.gitignore` files from the base in an isolated work tree, without host-local excludes or candidate ignore files. Materialize only those base files; do not follow symlinks. Remove matching additions via a scratch index, leaving tracked paths alone. If the resulting tree equals the base, return no changes.

### Check a private snapshot and publish its tree by compare-and-set

Create a clean, read-only Git source for the filtered tree, with only the checked snapshot and its base ancestry reachable. Clone it into a fresh check VM. Run the caller's check in the writable guest `/work` with bounded output and a deadline, offline and without credentials. A shell is needed for the caller's `--check` string; it runs only in the check VM. Never derive the command from candidate files or read back a tree from the check workspace.

After exit zero, create the publication commit from the recorded checked tree and fixed base using the host-supplied message and identity. Transfer only the verified commit/history to the real repository without updating branches or `FETCH_HEAD`. Use an expected-absent ref update for `refs/heads/loopfab/<id>`. That update is the publication point; a concurrent ref wins, and an interruption after successful publication does not roll it back. Clean up scratch files and any temporary refs by scope.

### Use native Effect CLI in the follow-on app change

In `add-local-run-cli`, define `run` with `Command.make`, positional `Argument.File("issue")`, and required `Flag.String("check")` from `effect/cli` in the existing Effect `4.1.5`. `Command.run` provides parsing, help, and version handling; `Command.runWith` accepts explicit arguments for tests. Use `NodeServices.layer` and `NodeRuntime.runMain` from matching `@effect/platform-node@4.1.5` after dependency approval. Keep this unstable API inside `apps/cli`.

Yargs can await an `Effect.runPromise` handler through `parseAsync`, but adds a parser dependency and a second error/runtime boundary. Do not add yargs or a handwritten parser. The build station has no CLI dependency.

The app handles repository preflight, Markdown decoding, provider configuration, and report-file rendering. Verify that `--help`, `--version`, unknown flags, and missing operands do not start a VM; a passing fixture run publishes once, and quota or check failure leaves the branch untouched.

## Risks / Trade-offs

- A passing check proves only that the trusted command exited zero on the checked tree. Candidate source, tests, and files loaded by trusted configs can still influence it. Code review and stronger gate policies remain separate.
- The check VM must already have its tools. The M1 acceptance fixture uses `node --test` without dependency installation or network access.
- A lost ref race can leave unreferenced Git objects in the host object store. Keep the winner's ref intact and let normal Git maintenance collect unreachable objects.

## Migration Plan

Add the station without changing existing contracts. Wire it into the local app in a separate change; no existing users or files need migration.
