## Why

Agent and check VMs boot from an image that holds the base branch's dependencies, but a candidate that adds a library fails its offline check, because the packages aren't in the image. Rebuilding the image for every new library is too strict, and the build station refuses any change to `package.json` or a lockfile anyway, through a list of JavaScript files hard-coded in `packages/stations/build/src/intake.ts`. That list also leaves `Cargo.toml`, `pyproject.toml` and `go.mod` unprotected in other repositories. Installing from a store-only image is also slow: the first offline install in each VM takes about 95 s while the image layer is copied, against 0.3 s when the installed `node_modules` is in the image (spike, 2026-12-15).

## What Changes

- A new `dependencies:` section in `.loopfab/config.yaml`: `key` path globs, `changes` (`deny`, `approve` or `allow`, default `approve`), a `fetch` command with its allowed hosts, the `cache` folders to collect, and `agentNetwork`.
- **BREAKING** **Protected paths come from config.** `build.protected` lists path globs that a candidate may not change. The hard-coded JavaScript list is removed; `.loopfab/**` and the fixed folder stay protected. A repository that relied on the old list must list those files.
- **Dependency changes.** A candidate that changes a key file is handled by `dependencies.changes`: `deny` ends the build as `gate-changed`; `approve` publishes after the check, and the workflow then waits for approval with the changed files listed (a rejection revises the build with the reason); `allow` continues. The build outcome always lists the changed key files.
- The build and repair prompts name the protected globs, and the key globs when changes are denied, instead of forbidding all manifests and lockfiles.
- **Dependency delta.** For each pair of image and candidate key files without a cached delta, loopfab runs one fetch VM. It boots from the image of the VM that will use the delta, can reach only the `fetch.allow` hosts, runs the fetch command on the candidate tree, and exports the files under the `cache` folders that the command added or changed. The host keeps the bundle at `~/.cache/loopfab/dependencies/<image-digest>/<key>.tar`.
- The fetch VM is where supply-chain checks run (for pnpm, `minimumReleaseAge`). A fetch that fails is a check failure, so the build gets a repair turn with the fetch output.
- Check and acceptance VMs unpack the candidate's delta before their command and stay offline. Agent VMs unpack the base's delta.
- When `dependencies.agentNetwork` is true, agent VMs may also reach the `fetch.allow` hosts, so an agent can add a library (`pnpm add`).
- **Prepared workspace.** When the image's `/work` already holds ignored files, such as an installed `node_modules`, the clone fills `/work` in place and keeps them, so the install only links the difference.
- This repo's `images/loopfab-dev` installs the base branch into `/work`. Its check command becomes `pnpm install --offline --frozen-lockfile --trust-lockfile && pnpm check`.

## Capabilities

### New Capabilities

- `dependencies/cache`: the key, the fetch VM, the delta bundle and applying it.

### Modified Capabilities

- `cli/config`: the `dependencies:` section and `build.protected`.
- `cli/workflow`: waiting for approval of dependency changes.
- `cli/build`: showing changed dependency files.
- `sandbox/workspace`: cloning into a prepared `/work`.
- `stations/build`: protected paths from config, dependency changes, the fetch before the check, fetch failures as check failures, deltas in agent and check VMs, and agent network.
- `stations/verify`: the candidate's delta in acceptance VMs.

## Impact

- New package `packages/dependencies` (`@loopfab/dependencies`): the key, the fetch VM and applying deltas. No new third-party dependencies.
- `packages/sandbox/src/workspace.ts`, `packages/stations/build` (`intake.ts`, `repair.ts` and the build prompt), `packages/stations/verify`, `apps/cli/src/config.ts`, the workflow runner and their tests.
- `images/loopfab-dev/Dockerfile` and `build.sh`, `.loopfab/config.yaml`, `examples/full/.loopfab/config.yaml`, and the CLI `AGENTS.md` and CHANGELOG.
- Repositories without a `dependencies:` section get no deltas and no dependency approval. Without `build.protected`, only `.loopfab/**` and the fixed folder are protected.
